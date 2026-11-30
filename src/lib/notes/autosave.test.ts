import { describe, expect, it } from "vitest";
import { NoteAutosaver, statusText, type DraftStore, type NoteBackend, type NoteDraft, type SaveResult, type SavedNote } from "./autosave";

/** A fake server with real revision checks, whose responses the test releases by hand. */
function fakeServer() {
  const rows = new Map<string, SavedNote>();
  const queue: { run: () => SaveResult; resolve: (r: SaveResult) => void }[] = [];
  let n = 0;
  let offline = false;
  const backend: NoteBackend = {
    create: (d) =>
      new Promise((resolve) =>
        queue.push({
          resolve,
          run: () => {
            if (offline) return { ok: false, error: "Failed to fetch", offline: true };
            const note = { ...d, id: `n${++n}`, revision: 1, updated_at: new Date().toISOString() };
            rows.set(note.id, note);
            return { ok: true, note };
          },
        }),
      ),
    update: (id, base, d) =>
      new Promise((resolve) =>
        queue.push({
          resolve,
          run: () => {
            if (offline) return { ok: false, error: "Failed to fetch", offline: true };
            const row = rows.get(id);
            if (!row || row.revision !== base) return { ok: false, conflict: true, server: row ?? null };
            const note = { ...row, ...d, revision: row.revision + 1, updated_at: new Date().toISOString() };
            rows.set(id, note);
            return { ok: true, note };
          },
        }),
      ),
  };
  return {
    rows,
    backend,
    pending: () => queue.length,
    setOffline: (v: boolean) => (offline = v),
    /** Answer the oldest request. */
    async release() {
      const q = queue.shift();
      if (!q) throw new Error("no request in flight");
      q.resolve(q.run());
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

function manualTimers() {
  let timers: { fn: () => void; ms: number }[] = [];
  return {
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (t: unknown) => (timers = timers.filter((x) => x !== t)),
    /** Fire every timer that is due (all of them: time is not modelled). */
    async tick() {
      const due = timers;
      timers = [];
      for (const t of due) t.fn();
      await new Promise((r) => setTimeout(r, 0));
    },
    count: () => timers.length,
    lastMs: () => timers[timers.length - 1]?.ms,
  };
}

function memoryStore(): DraftStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v), remove: (k) => void data.delete(k) };
}

const d = (content: string, title = "", is_pinned = false): NoteDraft => ({ title, content, is_pinned });

describe("NoteAutosaver", () => {
  it("debounces typing into one save, then creates the note", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const a = new NoteAutosaver(s.backend, { ...t, store: null });
    a.edit(d("H"));
    a.edit(d("He"));
    a.edit(d("Hello"));
    expect(a.state.status).toBe("pending");
    expect(t.count()).toBe(1);
    await t.tick();
    expect(a.state.status).toBe("saving");
    await s.release();
    expect(a.state).toMatchObject({ status: "saved", id: "n1", revision: 1 });
    expect(s.rows.get("n1")?.content).toBe("Hello");
  });

  it("never lets an older request overwrite newer typing", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const a = new NoteAutosaver(s.backend, { ...t, store: null });
    a.edit(d("first"));
    await t.tick();
    // Typing continues while the first save is in flight: no second request is sent yet.
    a.edit(d("first and second"));
    await t.tick();
    expect(s.pending()).toBe(1);
    await s.release();
    expect(a.state.status).toBe("pending");
    await t.tick();
    expect(s.pending()).toBe(1);
    await s.release();
    expect(a.state).toMatchObject({ status: "saved", revision: 2 });
    expect(s.rows.get("n1")?.content).toBe("first and second");
  });

  it("reports a conflict when the note changed elsewhere, and keeps my text until I choose", async () => {
    const s = fakeServer();
    const t = manualTimers();
    s.rows.set("x", { id: "x", title: "", content: "v1", is_pinned: false, revision: 1, updated_at: "2026-11-30T00:00:00Z" });
    const a = new NoteAutosaver(s.backend, { ...t, id: "x", revision: 1, store: null });
    // Another tab saves first.
    s.rows.set("x", { ...s.rows.get("x")!, content: "from the other tab", revision: 2 });
    a.edit(d("mine"));
    await t.tick();
    await s.release();
    expect(a.state.status).toBe("conflict");
    expect(a.state.server?.content).toBe("from the other tab");
    expect(statusText(a.state)).toMatch(/changed in another tab/);
    expect(s.rows.get("x")?.content).toBe("from the other tab");
    // More typing during a conflict is kept but not sent.
    a.edit(d("mine, longer"));
    expect(s.pending()).toBe(0);
    a.resolve("mine");
    await new Promise((r) => setTimeout(r, 0));
    await s.release();
    expect(a.state).toMatchObject({ status: "saved", revision: 3 });
    expect(s.rows.get("x")?.content).toBe("mine, longer");
  });

  it("can take the other copy instead", async () => {
    const s = fakeServer();
    const t = manualTimers();
    s.rows.set("x", { id: "x", title: "T", content: "theirs", is_pinned: true, revision: 5, updated_at: "2026-11-30T00:00:00Z" });
    let replaced: NoteDraft | null = null;
    const a = new NoteAutosaver(s.backend, { ...t, id: "x", revision: 4, store: null, onReplace: (x) => (replaced = x) });
    a.edit(d("mine"));
    await t.tick();
    await s.release();
    a.resolve("theirs");
    expect(replaced).toEqual({ title: "T", content: "theirs", is_pinned: true });
    expect(a.state).toMatchObject({ status: "saved", revision: 5 });
    expect(a.dirty).toBe(false);
  });

  it("recreates a note deleted elsewhere if I keep mine", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const a = new NoteAutosaver(s.backend, { ...t, id: "gone", revision: 1, store: null });
    a.edit(d("still want this"));
    await t.tick();
    await s.release();
    expect(a.state).toMatchObject({ status: "conflict", server: null });
    expect(statusText(a.state)).toMatch(/deleted/);
    a.resolve("mine");
    await new Promise((r) => setTimeout(r, 0));
    await s.release();
    expect(a.state.status).toBe("saved");
    expect(a.state.id).toBe("n1");
  });

  it("goes offline, keeps the draft in the browser, retries with backoff and saves when back", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const store = memoryStore();
    const a = new NoteAutosaver(s.backend, { ...t, id: null, draftKey: "new:chip", store, retryMs: [1000, 5000] });
    s.setOffline(true);
    a.edit(d("typed on a train"));
    expect(store.data.get("new:chip")).toContain("typed on a train");
    await t.tick();
    await s.release();
    expect(a.state.status).toBe("offline");
    expect(t.lastMs()).toBe(1000);
    await t.tick();
    await s.release();
    expect(t.lastMs()).toBe(5000);
    s.setOffline(false);
    a.retry();
    await new Promise((r) => setTimeout(r, 0));
    await s.release();
    expect(a.state.status).toBe("saved");
    expect(store.data.size).toBe(0);
  });

  it("restores an unsaved draft from the browser and saves it", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const store = memoryStore();
    store.data.set("note:x", JSON.stringify({ title: "Kept", content: "not saved before the tab closed", is_pinned: false, base: 1 }));
    s.rows.set("x", { id: "x", title: "Kept", content: "old", is_pinned: false, revision: 1, updated_at: "2026-11-30T00:00:00Z" });
    const a = new NoteAutosaver(s.backend, { ...t, id: "x", revision: 1, store });
    expect(a.restoreDraft()?.content).toBe("not saved before the tab closed");
    expect(a.state.restored).toBe(true);
    await t.tick();
    await s.release();
    expect(s.rows.get("x")?.content).toBe("not saved before the tab closed");
    expect(store.data.size).toBe(0);
  });

  it("does not save an empty note", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const a = new NoteAutosaver(s.backend, { ...t, store: null });
    a.edit(d("   "));
    await t.tick();
    expect(s.pending()).toBe(0);
    expect(a.state.status).toBe("idle");
  });

  it("flush saves straight away (for pin, blur or leaving)", async () => {
    const s = fakeServer();
    const t = manualTimers();
    const a = new NoteAutosaver(s.backend, { ...t, store: null });
    a.edit(d("pin me", "", true));
    const done = a.flush();
    await s.release();
    await done;
    expect(s.rows.get("n1")?.is_pinned).toBe(true);
    expect(t.count()).toBe(0);
  });
});
