/**
 * Tests sign-in against a throwaway copy of the website's accounts: the real migrations and Row Level Security in a local
 * PostgreSQL, with stand-ins for Google and email (scripts/e2e/mock-supabase.cjs).
 *
 *   node desktop/test-accounts.mjs [cargo test arguments]          the native side's own tests
 *   node desktop/test-accounts.mjs --app <program> <folder>        drives the self-test app: two accounts, then two
 *                                                                  launches with no connection at first; reports go into the folder
 *   node desktop/test-accounts.mjs --browser <program> <folder>    the self-test app and the website in a real browser on
 *                                                                  one account (npm run build:accounts-e2e first)
 *
 * Needs PostgreSQL's programs (PG_BIN names their folder). On Linux run --app under xvfb-run and dbus-run-session.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import http from "node:http";
import net from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_PORT, startBrowser } from "./test-browser.mjs";
import { startGitServer } from "./test-git-server.mjs";

const { startMockSupabase } = createRequire(import.meta.url)("../scripts/e2e/mock-supabase.cjs");
const here = fileURLToPath(new URL(".", import.meta.url));
/** A database of its own for the synchronization tests, and the website's own code to be the other device. */
async function startWebsite() {
  const cloud = await startMockSupabase(0);
  const site = spawn(process.execPath, [join(here, "../node_modules/tsx/dist/cli.mjs"), join(here, "test-website-client.mts"), cloud.url], { cwd: join(here, ".."), stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise((ok, no) => (site.stdout.on("data", (d) => ok(String(d).trim())), site.on("exit", (code) => no(new Error(`the website's client ended (${code})`)))));
  return { env: { SEMITREE_TEST_SYNC_URL: cloud.url, SEMITREE_TEST_WEBSITE_URL: url }, stop: () => (site.removeAllListeners("exit"), site.kill(), cloud.stop()) };
}
const run = (program, args, options) => new Promise((r) => spawn(program, args, options).on("exit", (code) => r(code ?? 1)));
const mode = process.argv[2];
const server = await startMockSupabase(mode === "--browser" ? SITE_PORT : 0);
const git = await startGitServer();

let failed = false;
if (mode === "--app") await testApp(resolve(process.argv[3]), resolve(process.argv[4]), ["accounts", "centre", "offline"]);
else if (mode === "--browser") await testApp(resolve(process.argv[3]), resolve(process.argv[4]), ["browser"]);
else {
  const website = await startWebsite();
  failed = (await run("cargo", ["test", ...process.argv.slice(2)], { cwd: join(here, "src-tauri"), stdio: "inherit", env: { ...process.env, ...website.env, SEMITREE_TEST_SUPABASE_URL: server.url, SEMITREE_TEST_GIT_URL: git.url } })) !== 0;
  await website.stop();
}
await server.stop();
git.stop();
process.exit(failed ? 1 : 0);

function check(name, ok, note = "") {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${note ? ` (${note})` : ""}`);
  failed ||= !ok;
}

async function testApp(program, out, phases) {
  const home = join(out, "home");
  const keychain = join(out, "keychain");
  const network = join(out, "network");
  rmSync(out, { recursive: true, force: true });
  for (const d of [home, keychain]) mkdirSync(d, { recursive: true });

  // The app reaches the server through this door, which really closes when the test goes offline.
  const sockets = new Set();
  const door = net.createServer((from) => {
    const to = net.connect(new URL(server.url).port, "127.0.0.1");
    for (const [a, b] of [[from, to], [to, from]]) {
      sockets.add(a);
      a.pipe(b);
      a.on("error", () => b.destroy()).on("close", () => (sockets.delete(a), b.destroy()));
    }
  });
  const open = (port = 0) => new Promise((r) => door.listen(port, "127.0.0.1", r));
  await open();
  const { port } = door.address();
  const watch = setInterval(() => {
    const want = existsSync(network) ? readFileSync(network, "utf8") : "up";
    if (want === "down" && door.listening) {
      door.close();
      sockets.forEach((s) => s.destroy());
    } else if (want === "up" && !door.listening) void open(port);
  }, 50);

  // The page asks here for a picture of the screen. Everything else goes on to the server, past the door.
  const shots = join(out, "shots");
  mkdirSync(shots);
  const website = mode === "--browser" ? await startBrowser(server, shots) : null;
  const helper = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", async () => {
      if (req.url === "/shot") {
        const file = join(shots, `${JSON.parse(body).name}.png`);
        try {
          if (process.platform === "darwin") execFileSync("screencapture", ["-x", file]);
          else execFileSync("import", ["-window", "root", file], { stdio: "ignore" });
        } catch {
          /* no picture */
        }
        return res.writeHead(200, { "Content-Type": "application/json" }).end('{"answer":null}');
      }
      if (req.url === "/browser") {
        const [code, answer] = await website.run(JSON.parse(body)).then((a) => [200, { answer: a ?? null }], (e) => (console.log(`    browser: ${e.message}`), [500, {}]));
        return res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(answer));
      }
      const r = await fetch(server.url + req.url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      res.writeHead(r.status, { "Content-Type": "application/json" }).end(await r.text());
    });
  });
  await new Promise((r) => helper.listen(0, "127.0.0.1", r));

  const env = { ...process.env, HOME: home, SEMITREE_TEST_SUPABASE_URL: `http://127.0.0.1:${port}`, SEMITREE_TEST_SERVER_URL: `http://127.0.0.1:${helper.address().port}`, SEMITREE_TEST_INTERNET_URL: `http://127.0.0.1:${port}/__test/issued`, SEMITREE_SELF_TEST_SECONDS: "400", SEMITREE_TEST_SUPABASE_KEY: "test-anon-key", SEMITREE_TEST_NETWORK: network, SEMITREE_TEST_KEYCHAIN: keychain, SEMITREE_SELF_TEST_SCRIPT: join(here, "self-test/driver.js") };
  for (const name of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];
  if (process.platform === "darwin") {
    // A Keychain of the test home's own, so the person's is never touched.
    mkdirSync(join(home, "Library/Keychains"), { recursive: true });
    mkdirSync(join(home, "Library/Preferences"), { recursive: true });
    for (const args of [["create-keychain", "-p", "", "login.keychain-db"], ["default-keychain", "-s", "login.keychain-db"], ["unlock-keychain", "-p", "", "login.keychain-db"]]) execFileSync("security", args, { env, stdio: "inherit" });
  }

  for (const phase of phases) {
    const report = join(out, `report-${phase}.json`);
    const code = await run(program, [], { env: { ...env, SEMITREE_SELF_TEST: phase, SEMITREE_SELF_TEST_REPORT: report }, stdio: "ignore" });
    let r;
    try {
      r = JSON.parse(readFileSync(report, "utf8"));
    } catch {
      check(`${phase}: a report`, false, `exit code ${code}`);
      break;
    }
    for (const s of r.results) check(s.name, s.ok, s.note);
    for (const e of r.errors) check(`page error: ${e}`, false);
    check(`${r.passed} of ${r.total} steps on the ${phase} launch`, r.passed === r.total && code === 0, `exit code ${code}`);
    // Between the launches the account is signed in, so its session has to be somewhere: only in the Keychain.
    lookForSecrets(home, await (await fetch(`${server.url}/__test/issued`)).json(), phase);
  }
  if (website) await website.stop();
  const left = files(home).filter((f) => f.includes("/accounts/"));
  if (!website) check("only the other account's folder is left", new Set(left.map((f) => f.split("/accounts/")[1].split("/")[0])).size === 1);
  clearInterval(watch);
  if (door.listening) door.close();
  helper.close();
  sockets.forEach((s) => s.destroy());
}

function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

/** No token or one-time code may be in anything the app wrote: its records, logs, or the pages' own storage. */
function lookForSecrets(home, issued, phase) {
  const all = files(home).filter((f) => !f.includes("/Library/Keychains/"));
  const found = all.filter((f) => {
    // A database's own scratch files go when the last process lets go of them.
    if (!existsSync(f)) return false;
    const bytes = readFileSync(f);
    return issued.some((t) => bytes.includes(t) || bytes.includes(Buffer.from(t, "utf16le")));
  });
  const logs = all.filter((f) => f.endsWith(".log"));
  check(`no token or code in ${all.length} files after the ${phase} launch, ${logs.length} of them logs`, issued.length > 0 && logs.length > 0 && !found.length, found.join(", "));
}
