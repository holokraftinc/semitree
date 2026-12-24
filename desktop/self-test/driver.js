/* The page's half of the self-test (src-tauri/src/self_test.rs). It uses the app through its own buttons and menu
   commands, one list of steps per launch, and carries its place across page loads in sessionStorage. */
(() => {
  if (window.top !== window) return;
  const KEY = "self-test";
  const ask = (action, value = null) => window.__TAURI_INTERNALS__.invoke("self_test_report", { action, value });
  const call = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const el = (id) => document.querySelector(`[data-testid="${id}"]`);
  const wait = async (what, test, ms = 30000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await test();
      if (v) return v;
      if (Date.now() > end) throw new Error(`waited too long for ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const need = (id, ms) => wait(id, () => el(id), ms);
  const press = async (id) => (await wait(`${id} to be ready`, () => el(id) && !el(id).disabled && el(id))).click();
  const fill = (input, value) => {
    const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  };
  const editor = () => document.querySelector('[data-testid="ws-editor"] .cm-content')?.cmTile?.view;
  const typeAtEnd = (text) => editor().dispatch({ changes: { from: editor().state.doc.length, insert: text }, userEvent: "input.type" });
  const saved = () => wait("saved", () => el("ws-save-status")?.dataset.kind === "saved");
  const projectId = () => new URLSearchParams(location.search).get("id");
  const refused = async (command, args) => {
    try {
      await call(command, args);
    } catch (e) {
      return /not allowed|not found/i.test(String(e));
    }
    return false;
  };
  const assert = (ok, text) => {
    if (!ok) throw new Error(text);
  };

  /** Steps marked `moves` end by leaving the page; the next one starts on the new page. */
  const PHASES = {
    first: [
      ["opens on its own Home screen, from inside the app", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        assert(/^(tauri:|http:\/\/tauri\.localhost)/.test(location.href), location.href);
        await need("recent-empty");
        assert(el("nav-rtl").disabled, "RTL Studio is offered with no project");
        return `${location.href}, ${navigator.userAgent}`;
      }],
      ["has no internet access from its pages", async () => {
        for (const url of ["https://semitree.in/", "https://fonts.googleapis.com/"]) {
          const got = await fetch(url).then(() => true, () => false);
          assert(!got, `${url} was reached`);
        }
      }],
      ["gives its pages no file, shell or window command", async () => {
        for (const c of ["plugin:fs|read_text_file", "plugin:shell|execute", "plugin:dialog|open", "plugin:window|create", "plugin:event|listen", "plugin:log|log", "plugin:window-state|save_window_state"])
          assert(await refused(c, {}), `${c} was not refused`);
        for (const id of ["../../etc", "/etc/passwd"]) await call("get_project", { id }).then(() => assert(false, id), () => {});
      }],
      ["New Project in the menu opens the form", () => ask("menu", "new-project"), true],
      ["makes a project from a starter template", async () => {
        const name = await need("new-design-name");
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        fill(name, "Self test");
        const pick = el("new-design-template");
        const option = [...pick.options].find((o) => /counter/i.test(o.textContent));
        fill(pick, option.value);
        await new Promise((r) => setTimeout(r, 100));
        const page = performance.timeOrigin;
        await press("new-design-create");
        await wait("the project", () => location.pathname.startsWith("/chip-lab/design/"));
        // The website's form moves to the project without a page load.
        assert(performance.timeOrigin === page, "loaded again");
        return option.textContent;
      }],
      ["RTL Studio opens with its editor, colours and files", async () => {
        await wait("the editor", editor);
        assert(document.querySelectorAll('[data-testid="ws-editor"] .cm-line span').length > 5, "no syntax colours");
        await wait("the window title", async () => (await ask("title")) === "Self test");
        await saved();
        return `${document.querySelectorAll('[role="treeitem"], [data-testid="explorer-file"]').length} explorer rows`;
      }],
      ["Compile in the menu compiles the project", async () => {
        await ask("menu", "compile");
        const c = await need("ws-compile-class", 60000);
        await wait("success", () => el("ws-compile-class")?.dataset.class === "success", 60000);
        return c.textContent;
      }],
      ["typing is saved to disk by Save in the menu", async () => {
        typeAtEnd("\n// kept by save\n");
        await ask("menu", "save");
        await saved();
        const p = await call("get_project", { id: projectId() });
        assert(Object.values(p.files).some((t) => t.includes("kept by save")), "not in the project");
        return `version ${p.version_number}`;
      }],
      ["Simulation Studio opens from the menu", async () => {
        await ask("menu", "simulation-studio");
        await need("sim-studio");
      }],
      ["Simulate in the menu runs the testbench", async () => {
        await ask("menu", "simulate");
        const result = await wait("a result", () => el("sim-result"), 60000);
        assert(result.dataset.functional === "passed", result.textContent);
        const runs = await wait("the run in the history", async () => {
          const r = await call("list_runs", { project: projectId(), limit: 10 });
          return r.some((x) => x.kind === "simulate") && r;
        });
        const sim = runs.find((r) => r.kind === "simulate");
        assert(sim.wave_path && sim.log_path && sim.inputs_path, "its files were not kept");
        return `${sim.verdict} in ${sim.duration_ms} ms`;
      }],
      ["a stored waveform opens", async () => {
        const run = (await call("list_runs", { project: projectId(), limit: 10 })).find((r) => r.kind === "simulate");
        const bytes = new Uint8Array(await call("read_run_file", { id: run.id, kind: "wave" }));
        assert(bytes[0] === 0x1f && bytes[1] === 0x8b, "not the waveform");
        await press("sim-open-wave");
        await wait("the waveform", () => document.querySelector("canvas, [data-testid^=wave]"));
        return `${bytes.length} bytes`;
      }],
      ["synthesis works in the simple view", async () => {
        await press("design-view-toggle");
        await wait("the simple editor", () => !el("ws-editor") && document.querySelector(".cm-content")?.cmTile?.view?.state.doc.length);
        await press("synth-button");
        await wait("gates", () => /\d/.test(el("synth-summary")?.textContent ?? ""), 90000).catch((e) => {
          throw new Error(`${e.message}: ${el("synth-panel")?.textContent.slice(0, 400)}`);
        });
        return el("synth-summary").textContent.slice(0, 120);
      }],
      ["back to the workspace view", async () => {
        await press("design-view-toggle");
        await wait("the editor", editor);
        await saved();
      }],
      ["a folder dropped on the window opens in place", () => ask("drop"), true],
      ["the dropped folder's files are the project", async () => {
        await wait("the editor", editor, 60000);
        const p = await call("get_project", { id: projectId() });
        assert(p.folder && Object.keys(p.files).join() === "blinky.v,tb/blinky_tb.v", Object.keys(p.files).join());
        assert(/left out/i.test(el("app-notice")?.textContent ?? ""), "nothing said about the file left out");
        typeAtEnd("\n// written in place\n");
        await ask("menu", "save");
        await saved();
      }],
      ["Settings opens from the menu", () => ask("menu", "settings"), true],
      ["Settings shows the version and preferences", async () => {
        await wait("the version", () => /\d+\.\d+/.test(el("app-version")?.textContent ?? ""));
        await need("studio-preferences-panel");
      }],
      ["the licences page is in the app", () => ask("menu", "licences"), true],
      ["licences and source offers open without the internet", async () => {
        await need("chip-lab-licences");
        assert(document.querySelectorAll('[data-testid="rust-licences"] li').length > 50, "no library list");
        for (const a of el("chip-lab-licences").querySelectorAll('a[href^="/chip-lab/"]')) {
          const r = await fetch(a.href);
          assert(r.ok && (await r.text()).length > 200, a.href);
        }
      }],
      ["a second window opens, and closes by itself", async () => {
        await ask("new-window");
        await wait("two windows", async () => (await ask("windows")) === 2);
        await new Promise((r) => setTimeout(r, 1000));
        await ask("close-others");
        await wait("one window", async () => (await ask("windows")) === 1, 9000);
      }],
      ["RTL Studio in the menu opens the last project", () => ask("menu", "rtl-studio"), true],
      ["Quit keeps typing that was never saved", async () => {
        await wait("the editor", editor);
        await saved();
        typeAtEnd("\n// kept by quit\n");
        await wait("the unsaved mark", () => el("ws-save-status").dataset.kind !== "saved", 2000);
      }],
    ],
    second: [
      ["starts again with the same projects", async () => {
        await wait("two projects", () => document.querySelectorAll('[data-testid="recent-project"]').length === 2);
        const list = await call("list_projects", { trash: false });
        const p = await call("get_project", { id: list.find((x) => x.folder).id });
        assert(Object.values(p.files).some((t) => t.includes("kept by quit")), "what was typed before Quit is gone");
        return list.map((x) => x.name).join(", ");
      }],
      ["the run history is still there", async () => {
        const list = await call("list_projects", { trash: false });
        const runs = await call("list_runs", { project: list.find((x) => x.name === "Self test").id, limit: 10 });
        assert(runs.length >= 2, `${runs.length} runs`);
      }],
    ],
  };

  const start = async () => {
    const phase = await ask("phase");
    if (phase === "hold" || !PHASES[phase]) return;
    if ((await ask("windows")) > 1 && !sessionStorage.getItem(KEY)) return; // The second window only has to open.
    const steps = PHASES[phase];
    const state = JSON.parse(sessionStorage.getItem(KEY) ?? '{"at":0,"results":[],"errors":[]}');
    const keep = () => sessionStorage.setItem(KEY, JSON.stringify(state));
    addEventListener("error", (e) => (state.errors.push(String(e.message)), keep()));
    addEventListener("unhandledrejection", (e) => (state.errors.push(String(e.reason)), keep()));
    addEventListener("securitypolicyviolation", (e) => {
      // The two tries at the internet are meant to be refused.
      if (/semitree\.in|googleapis/.test(e.blockedURI)) return;
      state.errors.push(`blocked: ${e.violatedDirective} ${e.blockedURI}`);
      keep();
    });
    while (state.at < steps.length) {
      const [name, run, moves] = steps[state.at];
      const from = Date.now();
      state.at++;
      if (moves) {
        state.results.push({ name, ok: true });
        keep();
        await run();
        await new Promise((r) => setTimeout(r, 20000));
        state.results[state.results.length - 1] = { name, ok: false, note: "the page never changed" };
        break;
      }
      try {
        state.results.push({ name, ok: true, note: (await run()) ?? "", ms: Date.now() - from });
      } catch (e) {
        state.results.push({ name, ok: false, note: String(e?.message ?? e), ms: Date.now() - from });
        keep();
        break;
      }
      keep();
    }
    const passed = state.results.filter((r) => r.ok).length;
    await ask("done", { passed, total: steps.length, page: location.href, errors: state.errors, results: state.results });
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => void start());
  else void start();
})();
