/** A Git server for the tests: git's own http-backend behind a name and token, with one small repository, chip.git, and an empty one. */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const GIT_USER = "dev";
export const GIT_TOKEN = "token-of-the-test";

export async function startGitServer() {
  const root = mkdtempSync(join(tmpdir(), "semitree-git-"));
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  git(root, "init", "-q", "--bare", "-b", "main", "chip.git");
  git(join(root, "chip.git"), "config", "http.receivepack", "true");
  // Another one with nothing in it yet, to push to.
  git(root, "init", "-q", "--bare", "-b", "main", "empty.git");
  git(join(root, "empty.git"), "config", "http.receivepack", "true");
  git(root, "clone", "-q", "chip.git", "start");
  writeFileSync(join(root, "start/top.v"), "module top(input a, output y);\n  assign y = ~a;\nendmodule\n");
  git(join(root, "start"), "checkout", "-q", "-B", "main");
  git(join(root, "start"), "add", ".");
  git(join(root, "start"), "commit", "-qm", "Start");
  git(join(root, "start"), "push", "-q", "origin", "main");
  const program = join(git(root, "--exec-path").trim(), "git-http-backend");

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const sent = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString();
    if (sent !== `${GIT_USER}:${GIT_TOKEN}`) {
      req.resume();
      return void res.writeHead(401, { "WWW-Authenticate": 'Basic realm="test"' }).end();
    }
    const env = { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method, CONTENT_TYPE: req.headers["content-type"] ?? "", REMOTE_USER: GIT_USER, HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "", GIT_PROTOCOL: req.headers["git-protocol"] ?? "" };
    if (req.headers["content-length"]) env.CONTENT_LENGTH = req.headers["content-length"];
    const cgi = spawn(program, [], { env, stdio: ["pipe", "pipe", "ignore"] });
    req.pipe(cgi.stdin).on("error", () => {});
    const out = [];
    cgi.stdout.on("data", (d) => out.push(d));
    cgi.on("close", () => {
      const all = Buffer.concat(out);
      const end = all.indexOf("\r\n\r\n");
      const headers = Object.fromEntries(all.subarray(0, end).toString().split("\r\n").map((l) => l.split(/:\s*/, 2)));
      const status = parseInt(headers.Status ?? "200", 10);
      delete headers.Status;
      res.writeHead(status, headers).end(all.subarray(end + 4));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop() {
      server.close();
      server.closeAllConnections();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
