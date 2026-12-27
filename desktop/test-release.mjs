/**
 * Drives the self-test app through what a release must stand: finding things, results, the support report, updates that are
 * refused, cut off or good, an update that was interrupted, being killed while someone types, a full disk, and damaged records.
 * This program is the update server and everything else outside the app. The keys that sign the updates are made for the run.
 *
 *   node desktop/test-release.mjs <program> <folder for reports> [<the app.tar.gz of a newer self-test app>]
 *
 * With the third argument (macOS only) the app is copied, updates itself to that version, and starts again. On Linux run it
 * under xvfb-run and dbus-run-session, as root, because the small disk is a tmpfs.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = fileURLToPath(new URL(".", import.meta.url));
const mac = process.platform === "darwin";
const ID = "in.semitree.chiplab.selftest";
mkdirSync(process.argv[3], { recursive: true });
const program = resolve(process.argv[2]);
const newer = process.argv[4] && resolve(process.argv[4]);
const out = realpathSync(resolve(process.argv[3]));
const [home, saves, shots, keys, small] = ["home", "out", "shots", "keys", "small"].map((d) => join(out, d));
for (const f of readdirSync(out)) if (/^(app|report)-/.test(f)) rmSync(join(out, f));
for (const d of [home, saves, shots, keys, small]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const VERSION = JSON.parse(readFileSync(join(here, "src-tauri/tauri.conf.json"), "utf8")).version;
const NEWER = "1.0.0-beta.99";

const source = ts.transpileModule(readFileSync(join(here, "../src/features/chip-lab/sim-studio/fixtures/projects.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { COUNTER, COUNTER_TB } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

let failed = false;
const check = (name, ok, note = "") => {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${note ? ` (${note})` : ""}`);
  failed ||= !ok;
};
const dataOf = (h) => join(h, mac ? "Library/Application Support" : ".local/share", ID);
const files = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);
const sumOf = (dir, only = () => true) => {
  const h = createHash("sha256");
  for (const f of files(dir).filter(only).sort()) h.update(f.slice(dir.length)).update(readFileSync(f));
  return h.digest("hex");
};

// ------------------------------------------------------------------------------------------------ signed packages
const tauri = (...args) => execFileSync(process.execPath, [join(here, "../node_modules/@tauri-apps/cli/tauri.js"), ...args], { stdio: "pipe", env: { ...process.env, CI: "true" } });
const pack = newer ?? join(keys, "package.tar.gz");
if (!newer) writeFileSync(pack, randomBytes(3_000_000));
const packBytes = readFileSync(pack);
for (const k of ["ours", "theirs"]) tauri("signer", "generate", "--ci", "-p", "", "-w", join(keys, k));
/** Each signature is made from its own copy, as signing writes next to the file. */
const sign = (key, version) => {
  const f = join(keys, `${key}-${version}.tar.gz`);
  cpSync(pack, f);
  tauri("signer", "sign", "-f", join(keys, key), "-p", "", "--app-version", version, f);
  rmSync(f);
  return readFileSync(`${f}.sig`, "utf8");
};
const SIGNED = { good: sign("ours", NEWER), other: sign("theirs", NEWER), older: sign("ours", "0.9.0") };

// ------------------------------------------------------------------------------------------- the world outside the app
/** What the update server offers: release "none", "same" or "newer"; signature; how the package arrives. */
let feed = { release: "none", signature: "good", body: "whole" };
let asked = 0;
let app;
let killing = null;
let typed = 0;
const filler = join(small, "filler");
const OPS = {
  sources: () => ({ COUNTER, COUNTER_TB }),
  feed: (f) => void (feed = { ...feed, ...f }),
  asked: () => asked,
  after: ({ version }) => (version === NEWER ? "updated" : null),
  saved: ({ name }) => readFileSync(join(saves, name), "utf8"),
  /** Someone is typing now: line `n` is in the editor. The app is ended without a word a moment later. */
  typing({ n }) {
    typed = n;
    killing ??= setTimeout(() => app.kill("SIGKILL"), 1500 + Math.random() * 4000);
  },
  typed: () => typed,
  fill() {
    const f = openSync(filler, "w");
    for (const size of [1 << 20, 1 << 12, 512])
      try {
        for (;;) writeSync(f, Buffer.alloc(size, 7));
      } catch (e) {
        if (e.code !== "ENOSPC") throw e;
      }
    closeSync(f);
    return statSync(filler).size;
  },
  /** Whether the small disk has exactly this text under that name. */
  "on-disk": ({ name, text }) => files(join(small, "home")).some((f) => f.endsWith(`/${name}`) && readFileSync(f, "utf8") === text),
  free: () => rmSync(filler),
  shot({ name }) {
    try {
      const file = join(shots, `${name}.png`);
      if (mac) execFileSync("screencapture", ["-x", file]);
      else execFileSync("import", ["-window", "root", file]);
    } catch {
      /* no picture */
    }
  },
};
const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/latest.json") {
    asked++;
    if (feed.release === "none") return void res.writeHead(404).end();
    const platform = { url: `http://127.0.0.1:${server.address().port}/package`, signature: SIGNED[feed.signature] };
    const targets = ["darwin-aarch64", "darwin-x86_64", "linux-x86_64", "linux-aarch64"];
    return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ version: feed.release === "same" ? VERSION : NEWER, notes: "Waveforms open faster.", pub_date: "2026-12-27T00:00:00Z", platforms: Object.fromEntries(targets.map((t) => [t, platform])) }));
  }
  if (req.method === "GET" && req.url === "/package") {
    const bytes = feed.body === "changed" ? Buffer.concat([packBytes.subarray(0, -1), Buffer.from([packBytes.at(-1) ^ 1])]) : packBytes;
    res.writeHead(200, { "Content-Length": bytes.length });
    if (feed.body === "whole" || feed.body === "changed") return void res.end(bytes);
    // Half of it, and then the connection breaks, or goes silent.
    res.write(bytes.subarray(0, bytes.length >> 1), () => feed.body === "cut" && setTimeout(() => res.destroy(), 200));
    return;
  }
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    try {
      const answer = OPS[req.url.slice(1)](JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ answer: answer ?? null }));
    } catch (e) {
      console.log(`  outside: ${req.url}: ${e.message}`);
      res.writeHead(500).end();
    }
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const url = `http://127.0.0.1:${server.address().port}`;
const env = {
  ...process.env, SEMITREE_TEST_SUPABASE_URL: url, SEMITREE_TEST_KEYCHAIN: keys, SEMITREE_SELF_TEST_SCRIPT: join(here, "self-test/driver.js"), SEMITREE_SELF_TEST_OUT: saves, SEMITREE_SELF_TEST_SECONDS: "240",
  SEMITREE_TEST_UPDATES_URL: `${url}/latest.json`, SEMITREE_TEST_UPDATES_KEY: readFileSync(join(keys, "ours.pub"), "utf8").trim(),
};
for (const name of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];

/** One launch. `killed`: it is expected to be ended by force. */
async function launch(phase, { at = home, exe = program, killed = false } = {}) {
  const report = join(out, `report-${phase}.json`);
  rmSync(report, { force: true });
  killing = null;
  const said = join(out, `app-${phase}.log`);
  const log = openSync(said, "a");
  const code = await new Promise((r) => (app = spawn(exe, [], { env: { ...env, HOME: at, SEMITREE_SELF_TEST: phase, SEMITREE_SELF_TEST_REPORT: report }, stdio: ["ignore", log, log] })).on("exit", (c, signal) => r(signal ?? c)));
  clearTimeout(killing);
  if (killed && code === "SIGKILL") return true;
  // An app that was updated starts again as a process of its own, and that one writes the report.
  for (let i = 0; phase === "install" && i < 120 && !existsSync(report); i++) await new Promise((r) => setTimeout(r, 1000));
  let r;
  try {
    r = JSON.parse(readFileSync(report, "utf8"));
  } catch {
    check(`${phase}: a report`, false, `exit code ${code}`);
    console.log(readFileSync(said, "utf8").split("\n").slice(-25).join("\n"));
    return false;
  }
  for (const s of r.results) check(s.name, s.ok, s.note);
  for (const e of r.errors) check(`page error: ${e}`, false);
  const ok = r.passed === r.total && code === 0;
  check(`${r.passed} of ${r.total} steps on the ${phase} launch`, ok, `exit code ${code}`);
  if (!ok) console.log(readFileSync(said, "utf8").split("\n").slice(-25).join("\n"));
  return ok;
}

try {
  if (await launch("release")) {
    const report = readFileSync(join(saves, "diagnostics.txt"), "utf8");
    check("the saved report names no project, file, folder or address", !/Release check|counter|127\.0\.0\.1|\/home\/|\/Users\/|\/private\//.test(report.replace(/== What happened[\s\S]*?== /, "")), `${report.length} characters`);

    // The power goes while an update is being put in place: the old version starts again and says so.
    const kept = join(dataOf(home), "updates.json");
    writeFileSync(kept, JSON.stringify({ ...JSON.parse(readFileSync(kept, "utf8")), installing: [VERSION, NEWER] }));
    await launch("interrupted");

    let times = 0;
    for (; times < 5; times++) if (!(await launch("crash", { killed: true }))) break;
    check("killed while typing", times === 5, `${times} times, the last at line ${typed}`);
    if (times === 5) await launch("crash-last");

    // The records are gone in three ways. The sources are files of their own, and nothing may touch them.
    const data = dataOf(home);
    const isSource = (f) => /\.(v|sv)$/.test(f);
    const before = sumOf(data, isSource);
    const db = join(data, "chip-lab.sqlite3");
    for (const [how, harm] of [
      ["overwritten", () => writeFileSync(db, Buffer.concat([randomBytes(8192), readFileSync(db).subarray(8192)]))],
      ["cut short", () => writeFileSync(db, readFileSync(db).subarray(0, 5000))],
      ["deleted", () => rmSync(db)],
    ]) {
      for (const end of ["-wal", "-shm"]) rmSync(db + end, { force: true });
      harm();
      const ok = await launch("damaged");
      check(`records ${how}: every source file is as it was`, ok && sumOf(data, isSource) === before);
    }
    check("damaged records were set aside, not deleted", readdirSync(data).filter((f) => f.startsWith("damaged-")).length >= 2);
  }

  const image = join(out, "small.dmg");
  if (mac) {
    rmSync(image, { force: true });
    execFileSync("hdiutil", ["create", "-quiet", "-size", "400m", "-fs", "APFS", "-volname", "Semitree Small", image]);
    execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-mountpoint", small, image]);
  } else execFileSync("mount", ["-t", "tmpfs", "-o", "size=400m", "tmpfs", small]);
  try {
    const place = join(small, "home");
    mkdirSync(place);
    if (await launch("full", { at: place })) {
      // What the page showed must be what is on the disk after the end of the app.
      const kept = files(dataOf(place)).filter((f) => f.endsWith("a.v")).map((f) => readFileSync(f, "utf8"));
      check("what was saved after the disk was full is there after quitting", kept.some((t) => t.includes("written on a full disk")));
      await launch("full-again", { at: place });
    }
  } finally {
    execFileSync(...(mac ? ["hdiutil", ["detach", "-quiet", "-force", small]] : ["umount", ["-l", small]]));
    rmSync(image, { force: true });
  }

  if (newer && mac) {
    // As a person has it: in a folder of applications, and not in quarantine.
    const place = join(out, "Applications");
    rmSync(place, { recursive: true, force: true });
    mkdirSync(place);
    const bundle = dirname(dirname(dirname(program)));
    const copy = join(place, "Semitree Chip Lab Self Test.app");
    execFileSync("ditto", [bundle, copy]);
    feed = { release: "newer", signature: "good", body: "whole" };
    const ok = await launch("install", { exe: join(copy, "Contents/MacOS/semitree-chip-lab") });
    const version = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print CFBundleShortVersionString", join(copy, "Contents/Info.plist")], { encoding: "utf8" }).trim();
    check("the app on the disk is the new version, with its signature intact", ok && version === NEWER && !!execFileSync("codesign", ["--verify", "--deep", "--strict", copy]), version);
  }
} finally {
  server.closeAllConnections();
  server.close();
}
rmSync(keys, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
