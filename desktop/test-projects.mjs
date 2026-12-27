/**
 * Drives the self-test app through projects on the Mac: imports, folders opened in place, changes made by other apps, Git
 * with a real server, exports, a removable disk, and a restart. This program plays everything outside the app.
 *
 *   node desktop/test-projects.mjs <program> <folder for reports>     On Linux under xvfb-run and dbus-run-session.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, chmodSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startGitServer } from "./test-git-server.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const mac = process.platform === "darwin";
mkdirSync(process.argv[3], { recursive: true });
const program = resolve(process.argv[2]);
const out = realpathSync(resolve(process.argv[3]));
const [home, work, saves, shots] = ["home", "work", "out", "shots"].map((d) => join(out, d));
for (const d of [work]) if (existsSync(join(d, "soc"))) chmodSync(join(d, "soc"), 0o755);
for (const d of [home, work, saves, shots]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

const put = (path, text) => {
  mkdirSync(dirname(join(work, path)), { recursive: true });
  writeFileSync(join(work, path), text);
};
const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=Somebody", "-c", "user.email=somebody@example.test", ...args], { cwd: join(work, dir), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const alu = (op) => `\`include "defs.svh"\nmodule alu(input logic [\`W-1:0] a, b, output logic [\`W-1:0] y);\n  assign y = a ${op} b;\nendmodule\n`;

put("soc/rtl/core/alu.sv", alu("&"));
put("soc/rtl/core/mux.sv", "module mux(input logic s, a, b, output logic y);\n  assign y = s ? b : a;\nendmodule\n");
put("soc/rtl/include/defs.svh", "`define W 8\n");
put("soc/tb/alu_tb.sv", "module alu_tb;\n  logic [7:0] a = 1, b = 2, y;\n  alu dut(a, b, y);\n  initial begin #5 $display(\"y=%0d\", y); $finish; end\nendmodule\n");
put("soc/docs/spec.md", "# The ALU\n");
put("soc/docs/old.md", "# Not needed\n");
put("soc/chiplab.project.json", JSON.stringify({ version: 1, includeDirs: ["rtl/include"] }));
put("soc/Makefile", "all:\n\ttouch /tmp/semitree-ran-a-makefile\n");
put("soc/wave.vcd", "$timescale 1ns $end\n$scope module t $end\n$var wire 1 ! clk $end\n$upscope $end\n$enddefinitions $end\n#0\n0!\n#5\n1!\n#10\n0!\n#20\n1!\n");
put("soc/.gitignore", "sim_build/\n*.vcd\n");
git("soc", "init", "-q", "-b", "main");
git("soc", "add", ".");
git("soc", "commit", "-qm", "Start");
git("soc", "checkout", "-qb", "feature");
put("soc/rtl/core/alu.sv", alu("^"));
git("soc", "commit", "-qam", "Another ALU");
git("soc", "checkout", "-q", "main");
put("soc/sim_build/generated.v", "module generated; endmodule\n");
execFileSync("zip", ["-qr", "../soc.zip", "."], { cwd: join(work, "soc") });
for (let i = 0; i < 900; i++) put(`large/rtl/block${i % 30}/unit${i}.sv`, `module unit${i}(input logic clk, d, output logic q);\n${"  // A line that says something about this unit.\n".repeat(60)}  always_ff @(posedge clk) q <= d;\nendmodule\n`);
put("large/top.sv", `module top(input logic clk, d, output logic [899:0] q);\n${Array.from({ length: 900 }, (_, i) => `  unit${i} u${i}(clk, d, q[${i}]);`).join("\n")}\nendmodule\n`);

const server = await startGitServer();
const at = (path) => resolve(work, path);
const image = join(out, "disk.dmg");
let device = "";
const OPS = {
  write: ({ path, text }) => writeFileSync(at(path), text),
  read: ({ path }) => readFileSync(at(path), "utf8"),
  rename: ({ path, to }) => renameSync(at(path), at(to)),
  remove: ({ path }) => rmSync(at(path), { recursive: true }),
  list: ({ path }) => readdirSync(at(path), { recursive: true }).filter((f) => !f.startsWith(".git/")),
  /** One number for everything in a folder. */
  sum({ path }) {
    const h = createHash("sha256");
    for (const e of readdirSync(at(path), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).sort((a, b) => (join(a.parentPath, a.name) < join(b.parentPath, b.name) ? -1 : 1))) h.update(e.name).update(readFileSync(join(e.parentPath, e.name)));
    return h.digest("hex");
  },
  git: ({ path, args }) => git(path, ...args),
  "git-server": () => server.url,
  choose: ({ path }) => writeFileSync(join(saves, "choose"), at(path)),
  /** False for a user whom permissions don't stop. */
  deny({ path }) {
    if (process.getuid() === 0) return false;
    chmodSync(at(path), 0);
    return true;
  },
  allow: ({ path }) => chmodSync(at(path), 0o755),
  unzip: ({ path }) => execFileSync("unzip", ["-Z1", at(path)], { encoding: "utf8" }).trim().split("\n"),
  /** A disk image stands in for a USB stick: macOS mounts and removes it the same way. */
  attach() {
    if (!mac) return null;
    if (!existsSync(image)) {
      put("stick/rtl/a.v", "module a; endmodule\n");
      execFileSync("hdiutil", ["create", "-quiet", "-format", "UDRW", "-volname", "Semitree Stick", "-srcfolder", at("stick"), image]);
    }
    device = execFileSync("hdiutil", ["attach", image], { encoding: "utf8" }).match(/\/dev\/disk\d+/)[0];
    return "/Volumes/Semitree Stick/rtl";
  },
  /** By its device: macOS can unmount the disk and then find it busy for a moment, and by then it has no folder to name it by. */
  async detach() {
    for (let tries = 1; existsSync(device); tries++) {
      try {
        execFileSync("hdiutil", ["detach", "-force", device], { stdio: "pipe" });
        return;
      } catch (e) {
        console.log(`  outside: ${device} is still in after ${tries}: ${e.message}`);
        if (tries === 10) throw e;
        await new Promise((done) => setTimeout(done, 1000));
      }
    }
  },
  async shot({ name }) {
    await new Promise((r) => setTimeout(r, 400));
    const file = join(shots, `${name}.png`);
    try {
      if (mac) execFileSync("screencapture", ["-x", file]);
      else execFileSync("import", ["-window", "root", file]);
    } catch {
      /* no picture */
    }
  },
};
const helper = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", async () => {
    try {
      const answer = await OPS[req.url.slice(1)](JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ answer: answer ?? null }));
    } catch (e) {
      console.log(`  outside: ${req.url} ${body}: ${e.message}`);
      res.writeHead(500).end();
    }
  });
});
await new Promise((r) => helper.listen(0, "127.0.0.1", r));

const keychain = join(out, "keychain");
mkdirSync(keychain, { recursive: true });
const env = {
  ...process.env, HOME: home, SEMITREE_TEST_SUPABASE_URL: `http://127.0.0.1:${helper.address().port}`, SEMITREE_TEST_KEYCHAIN: keychain, SEMITREE_SELF_TEST_SCRIPT: join(here, "self-test/driver.js"),
  SEMITREE_SELF_TEST_FOLDER: work, SEMITREE_SELF_TEST_OUT: saves, SEMITREE_SELF_TEST_SECONDS: "600",
};
for (const name of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];
if (mac) {
  mkdirSync(join(home, "Library/Keychains"), { recursive: true });
  mkdirSync(join(home, "Library/Preferences"), { recursive: true });
  for (const args of [["create-keychain", "-p", "", "login.keychain-db"], ["default-keychain", "-s", "login.keychain-db"], ["unlock-keychain", "-p", "", "login.keychain-db"]]) execFileSync("security", args, { env, stdio: "inherit" });
}

let failed = false;
const check = (name, ok, note = "") => {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${note ? ` (${note})` : ""}`);
  failed ||= !ok;
};
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
for (const phase of ["projects", "again"]) {
  const report = join(out, `report-${phase}.json`);
  rmSync(report, { force: true });
  const said = join(out, `app-${phase}.log`);
  const log = openSync(said, "w");
  const code = await new Promise((r) => spawn(program, [], { env: { ...env, SEMITREE_SELF_TEST: phase, SEMITREE_SELF_TEST_REPORT: report }, stdio: ["ignore", log, log] }).on("exit", (c) => r(c ?? 1)));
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
  if (r.passed !== r.total) {
    console.log(readFileSync(said, "utf8").split("\n").slice(-25).join("\n"));
    break;
  }
}
const holding = [...files(home).filter((f) => !f.includes("/Library/Keychains/")), ...files(work)].filter((f) => readFileSync(f).includes("token-of-the-test"));
check("the Git token is in no file outside the Keychain", !holding.length, holding.join(", "));
check("nothing that was imported was run", !existsSync("/tmp/semitree-ran-a-makefile"));
helper.close();
server.stop();
process.exit(failed ? 1 : 0);
