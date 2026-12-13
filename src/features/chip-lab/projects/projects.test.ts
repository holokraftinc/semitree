import { describe, expect, it, vi } from "vitest";
import { createAutosaver, designZipEntries, downloadName, filesFingerprint, parseSimulationSummary, summarizeSimulation, zipBaseName } from "./DesignStorage";
import { crc32, makeZip, readStoredZip, safeZipName } from "./zip";
import { parseSharedDesign } from "./DesignRepository";
import { EXPIRY_OPTIONS, expiryDays, isShareToken, shareState, shareUrl, SHARE_VISIBILITY_TEXT, tokenFromHash } from "../sharing/share-token";

const TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_6";

describe("share tokens and links", () => {
  it("accepts only 43 URL-safe characters", () => {
    expect(TOKEN).toHaveLength(43);
    expect(isShareToken(TOKEN)).toBe(true);
    expect(isShareToken(TOKEN.slice(1))).toBe(false);
    expect(isShareToken(`${TOKEN.slice(1)}=`)).toBe(false);
    expect(isShareToken(`${TOKEN.slice(1)}/`)).toBe(false);
    expect(isShareToken(null)).toBe(false);
  });
  it("puts the token in the fragment, never the query string", () => {
    const url = shareUrl("https://semitree.in/", TOKEN);
    expect(url).toBe(`https://semitree.in/chip-lab/shared/#t=${TOKEN}`);
    expect(new URL(url).search).toBe("");
    expect(new URL(url).hash).toBe(`#t=${TOKEN}`);
    expect(() => shareUrl("https://semitree.in", "short")).toThrow();
  });
  it("reads the token back from the hash and ignores anything else", () => {
    expect(tokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash(`t=${TOKEN}&x=1`)).toBe(TOKEN);
    expect(tokenFromHash("#t=nope")).toBeNull();
    expect(tokenFromHash("")).toBeNull();
  });
  it("describes links as viewable by anyone with the link, never as private", () => {
    expect(SHARE_VISIBILITY_TEXT).toMatch(/anyone who has this link can view/i);
    expect(SHARE_VISIBILITY_TEXT).toMatch(/not private/i);
    expect(SHARE_VISIBILITY_TEXT).not.toMatch(/confidential/i);
  });
  it("expiry options and link states", () => {
    expect(expiryDays("never")).toBeNull();
    expect(expiryDays("7")).toBe(7);
    expect(EXPIRY_OPTIONS.every((o) => o.days === null || (o.days >= 1 && o.days <= 365))).toBe(true);
    expect(shareState({ revoked_at: null, expires_at: null })).toBe("live");
    expect(shareState({ revoked_at: "2026-12-01T00:00:00Z", expires_at: null })).toBe("revoked");
    expect(shareState({ revoked_at: null, expires_at: "2026-12-01T00:00:00Z" }, Date.parse("2026-12-02T00:00:00Z"))).toBe("expired");
  });
});

describe("ZIP export", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("round-trips text files, including non-ASCII names and text", () => {
    const zip = makeZip([
      { name: "and_gate.v", text: "module and_gate(input a, b, output y);\n  assign y = a & b;\nendmodule\n" },
      { name: "and_gate_tb.v", text: "// µs test — ✓\n" },
    ]);
    expect(Array.from(zip.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const back = readStoredZip(zip);
    expect(back.map((e) => e.name)).toEqual(["and_gate.v", "and_gate_tb.v"]);
    expect(back[1].text).toBe("// µs test — ✓\n");
  });
  it("never writes outside the archive folder", () => {
    expect(safeZipName("../../etc/passwd")).toBe("etc/passwd");
    expect(safeZipName("/abs\\win\\x.v")).toBe("abs/win/x.v");
    expect(safeZipName("a/./b/../c.v")).toBe("a/b/c.v");
    expect(readStoredZip(makeZip([{ name: "../x.v", text: "1" }, { name: "x.v", text: "2" }]))).toEqual([{ name: "x.v", text: "1" }]);
  });
  it("design ZIP has the files and a README", () => {
    const entries = designZipEntries({ name: "AND gate", top: "and_gate", language: "Verilog", files: { "and_gate_tb.v": "tb", "and_gate.v": "d" } });
    expect(entries.map((e) => e.name)).toEqual(["and_gate.v", "and_gate_tb.v", "README.txt"]);
    expect(entries[2].text).toContain("Top module: and_gate");
    expect(zipBaseName("My AND gate!")).toBe("My_AND_gate");
    expect(zipBaseName("!!!")).toBe("design");
    expect(downloadName("src/../counter.v", "x.v")).toBe("counter.v");
  });
});

describe("simulation summary", () => {
  const result = { outcome: "finished", simTime: "15000", precisionSeconds: 1e-12, verdict: { verdict: "PASS" as const, reason: "All 4 checks passed.", passed: 4, failed: 0 } };
  it("keeps only the verdict, counts, time and a fingerprint", async () => {
    const fp = await filesFingerprint({ design: { path: "a.v", text: "x" }, testbench: { path: "a_tb.v", text: "y" } });
    const s = summarizeSimulation(result, fp, "Icarus Verilog (vvp)", new Date("2026-12-13T10:00:00Z"));
    expect(s).toEqual({ verdict: "PASS", reason: "All 4 checks passed.", passed: 4, failed: 0, outcome: "finished", sim_time: "15 ns", ran_at: "2026-12-13T10:00:00.000Z", tool: "Icarus Verilog (vvp)", files_sha256: fp });
    expect(parseSimulationSummary(s)).toEqual(s);
    expect(parseSimulationSummary({ verdict: "GREAT", passed: 1, failed: 0 })).toBeNull();
  });
  it("the fingerprint changes when either file changes", async () => {
    const a = await filesFingerprint({ design: { path: "a.v", text: "x" }, testbench: { path: "a_tb.v", text: "y" } });
    const b = await filesFingerprint({ design: { path: "a.v", text: "x" }, testbench: { path: "a_tb.v", text: "y2" } });
    const c = await filesFingerprint({ design: { path: "a.v", text: "x" }, testbench: { path: "a_tb.v", text: "y" } });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });
});

describe("autosave scheduler", () => {
  it("waits for a pause in typing, then saves once", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => "saved" as const);
    const a = createAutosaver({ run, delay: 1000, maxWait: 10_000 });
    a.touch();
    await vi.advanceTimersByTimeAsync(500);
    a.touch();
    await vi.advanceTimersByTimeAsync(900);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it("still saves during non-stop typing (max wait)", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => "saved" as const);
    const a = createAutosaver({ run, delay: 1000, maxWait: 3000 });
    for (let i = 0; i < 10; i++) {
      a.touch();
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it("never runs two saves at once; an edit during a save saves again after", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    let calls = 0;
    const run = vi.fn(() => {
      calls++;
      return calls === 1 ? new Promise<"saved">((r) => (release = () => r("saved"))) : Promise.resolve("saved" as const);
    });
    const a = createAutosaver({ run, delay: 100 });
    a.touch();
    await vi.advanceTimersByTimeAsync(150);
    expect(run).toHaveBeenCalledTimes(1);
    a.touch();
    await vi.advanceTimersByTimeAsync(500);
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(150);
    expect(run).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
  it("stops after a conflict and retries after an error", async () => {
    vi.useFakeTimers();
    const outcomes = ["error", "conflict"] as const;
    let i = 0;
    const run = vi.fn(async () => outcomes[Math.min(i++, 1)]);
    const a = createAutosaver({ run, delay: 100, retry: 1000 });
    a.touch();
    await vi.advanceTimersByTimeAsync(150);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1100);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(a.pending).toBe(false);
    vi.useRealTimers();
  });
  it("cancel and dispose drop a pending save", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => "saved" as const);
    const a = createAutosaver({ run, delay: 100 });
    a.touch();
    a.cancel();
    await vi.advanceTimersByTimeAsync(500);
    a.touch();
    a.dispose();
    await vi.advanceTimersByTimeAsync(500);
    expect(run).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe("shared design parsing", () => {
  it("accepts the database's shape and keeps only known fields", () => {
    const d = parseSharedDesign({
      format: "semitree.chip-lab-share",
      version: 1,
      name: "AND gate",
      language: "verilog",
      top_module: "and_gate",
      design_version: 3,
      files: { "and_gate.v": "module and_gate; endmodule", junk: 5 },
      testbench_files: { "and_gate_tb.v": "tb" },
      author_label: null,
      shared_at: "2026-12-13T10:00:00Z",
      expires_at: null,
      includes: { testbench: true, description: false, simulation: false },
      user_id: "should-not-matter",
    });
    expect(d?.files).toEqual({ "and_gate.v": "module and_gate; endmodule" });
    expect(d?.testbench_files).toEqual({ "and_gate_tb.v": "tb" });
    expect(d && "user_id" in d).toBe(false);
    expect(d?.description).toBeUndefined();
  });
  it("rejects anything else", () => {
    expect(parseSharedDesign(null)).toBeNull();
    expect(parseSharedDesign({ name: "x" })).toBeNull();
  });
});
