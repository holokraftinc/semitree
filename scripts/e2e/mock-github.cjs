/* eslint-disable */
/**
 * A stand-in for GitHub, for the Chip Lab Git tests (unit tests of the chip-lab-git handler and the browser test).
 *
 * It models what the handler relies on, with GitHub's own rules where they matter for security:
 *   - The App's JSON Web Token is checked against the App's public key (RS256, iss, exp).
 *   - Installation tokens are limited to the repositories and permissions asked for, expire, and stop working
 *     when the installation is suspended or deleted, or the repository is removed from it.
 *   - The OAuth flow: authorize (auto-approves as the configured user) -> code -> user token; /user, /user/installations
 *     and their repositories; revoking the user token.
 *   - Git data: blobs (real Git blob ids), trees, commits, refs; fast-forward-only ref updates, protected branches,
 *     compare, commit lists and commit details with patches.
 * Every token handed out is recorded in `issued` so the browser test can check none reaches the page.
 *
 * Not a security boundary and never used outside tests.
 */
const http = require("node:http");
const crypto = require("node:crypto");

const sha1 = (b) => crypto.createHash("sha1").update(b).digest("hex");
const blobSha = (buf) => sha1(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf]));

function createGitHub({ appId = "4242", clientId = "Iv1.testclient", clientSecret = "test-client-secret", truncateAt = 100000 } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const state = {
    appId,
    clientId,
    clientSecret,
    privateKeyPem: privateKey.export({ type: "pkcs1", format: "pem" }),
    truncateAt,
    objects: new Map(), // sha -> { type, ... } (one object store for every repository; ids are content hashes)
    repos: new Map(), // id -> { id, full_name, private, default_branch, refs: Map, protected: Set, owner }
    installations: new Map(), // id -> { id, account: { login, type }, repos: Set, suspended, deleted, selection }
    users: new Map(), // login -> { id, login, access: Map(installationId -> Set(repoId)) }
    authorizeAs: null, // login used by the fake consent page
    codes: new Map(),
    userTokens: new Map(), // token -> login
    instTokens: new Map(), // token -> { installation, repoIds|null, perms, exp }
    issued: [], // every token string handed out
    calls: [],
    nextRepoId: 500,
    now: () => Date.now(),
  };

  // ---------------------------------------------------------------- git objects
  function putBlob(text) {
    const buf = Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8");
    const sha = blobSha(buf);
    state.objects.set(sha, { type: "blob", content: buf });
    return sha;
  }
  function putTree(entries) {
    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : 1));
    const sha = sha1("tree " + JSON.stringify(sorted));
    state.objects.set(sha, { type: "tree", entries: sorted });
    return sha;
  }
  /** files: { "path/to/file": text | { symlink: target } | { submodule: sha } | { binary: Buffer } } -> tree sha */
  function treeFromFiles(files) {
    const root = {};
    for (const [p, v] of Object.entries(files)) {
      const parts = p.split("/");
      let node = root;
      for (const seg of parts.slice(0, -1)) node = node[seg] = node[seg] || {};
      node[parts[parts.length - 1]] = { __leaf: v };
    }
    const build = (node) =>
      putTree(
        Object.entries(node).map(([name, v]) => {
          if (v && v.__leaf !== undefined) {
            const leaf = v.__leaf;
            if (leaf && typeof leaf === "object" && leaf.symlink) return { name, mode: "120000", type: "blob", sha: putBlob(leaf.symlink) };
            if (leaf && typeof leaf === "object" && leaf.submodule) return { name, mode: "160000", type: "commit", sha: leaf.submodule };
            if (leaf && typeof leaf === "object" && leaf.binary) return { name, mode: "100644", type: "blob", sha: putBlob(leaf.binary) };
            return { name, mode: "100644", type: "blob", sha: putBlob(leaf) };
          }
          return { name, mode: "040000", type: "tree", sha: build(v) };
        }),
      );
    return build(root);
  }
  function flatten(treeSha, prefix = "") {
    const out = [];
    const t = state.objects.get(treeSha);
    for (const e of t.entries) {
      const path = prefix + e.name;
      if (e.type === "tree") {
        out.push({ path, mode: e.mode, type: "tree", sha: e.sha });
        out.push(...flatten(e.sha, path + "/"));
      } else out.push({ path, mode: e.mode, type: e.type, sha: e.sha, size: e.type === "blob" ? state.objects.get(e.sha).content.length : undefined });
    }
    return out;
  }
  function filesOf(treeSha) {
    const m = new Map();
    for (const e of flatten(treeSha)) if (e.type !== "tree") m.set(e.path, e);
    return m;
  }
  function putCommit({ tree, parents, message, author }) {
    const date = new Date(state.now()).toISOString();
    const a = author || { name: "Someone Else", email: "someone@example.test", date };
    const sha = sha1("commit " + JSON.stringify({ tree, parents, message, a, n: Math.random() }));
    state.objects.set(sha, { type: "commit", tree, parents, message, author: { ...a, date: a.date || date }, login: a.login || null });
    return sha;
  }
  function ancestors(sha) {
    const seen = new Set();
    const stack = [sha];
    while (stack.length) {
      const s = stack.pop();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      const c = state.objects.get(s);
      if (c && c.type === "commit") stack.push(...c.parents);
    }
    return seen;
  }

  // ---------------------------------------------------------------- setup helpers (used by tests)
  function addUser(login, id) {
    const u = { id: id || 1000 + state.users.size, login, access: new Map() };
    state.users.set(login, u);
    return u;
  }
  function addRepo(full_name, files, { private: priv = false, default_branch = "main", id } = {}) {
    const rid = id || state.nextRepoId++;
    const tree = treeFromFiles(files);
    const c = putCommit({ tree, parents: [], message: "Initial commit", author: { name: "Repo Owner", email: "owner@example.test", login: full_name.split("/")[0] } });
    const repo = { id: rid, full_name, private: priv, default_branch, refs: new Map([[default_branch, c]]), protected: new Set(), size: 10 };
    state.repos.set(rid, repo);
    return repo;
  }
  function addInstallation(id, account, repoIds, { type = "User", selection = "selected" } = {}) {
    const inst = { id, account: { login: account, type }, repos: new Set(repoIds), suspended: false, deleted: false, selection };
    state.installations.set(id, inst);
    return inst;
  }
  function grant(login, installationId, repoIds) {
    state.users.get(login).access.set(installationId, new Set(repoIds));
  }
  /** Someone else pushes to a branch (changes: { path: text | null }). */
  function pushAs(repoId, branch, changes, message = "Remote change") {
    const repo = state.repos.get(repoId);
    const head = repo.refs.get(branch);
    const files = filesOf(state.objects.get(head).tree);
    const plain = {};
    for (const [p, e] of files) plain[p] = e.mode === "120000" ? { symlink: state.objects.get(e.sha).content.toString() } : e.type === "commit" ? { submodule: e.sha } : state.objects.get(e.sha).content;
    for (const [p, t] of Object.entries(changes)) if (t === null) delete plain[p];
    else plain[p] = t;
    const tree = treeFromFiles(plain);
    const c = putCommit({ tree, parents: [head], message });
    repo.refs.set(branch, c);
    return c;
  }
  function fileAt(repoId, branch, path) {
    const repo = state.repos.get(repoId);
    const e = filesOf(state.objects.get(repo.refs.get(branch)).tree).get(path);
    return e ? state.objects.get(e.sha).content.toString() : null;
  }
  function expireTokens() {
    for (const t of state.instTokens.values()) t.exp = 0;
  }

  // ---------------------------------------------------------------- auth checks
  function verifyAppJwt(auth) {
    const t = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const [h, p, s] = t.split(".");
    if (!h || !p || !s) return false;
    const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, "base64url"));
    if (!ok) return false;
    const c = JSON.parse(Buffer.from(p, "base64url").toString());
    const now = Math.floor(state.now() / 1000);
    return String(c.iss) === String(appId) && c.exp > now && c.iat <= now + 60 && c.exp - c.iat <= 660;
  }
  function instToken(auth) {
    const t = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const tok = state.instTokens.get(t);
    if (!tok) return null;
    const inst = state.installations.get(tok.installation);
    if (!inst || inst.deleted || inst.suspended || tok.exp < state.now()) return null;
    return { ...tok, inst };
  }
  const newToken = (prefix) => {
    const t = `${prefix}_${crypto.randomBytes(18).toString("hex")}`;
    state.issued.push(t);
    return t;
  };

  // ---------------------------------------------------------------- request handler
  async function handle(method, url, headers, body) {
    const u = new URL(url, "http://github.test");
    const p = u.pathname;
    const auth = headers.authorization || headers.Authorization || "";
    state.calls.push(`${method} ${p}`);
    const J = (status, json, extra) => ({ status, json, headers: extra || {} });
    const E = (status, message) => J(status, { message });
    let m;

    // OAuth (web host)
    if (method === "GET" && p === "/login/oauth/authorize") {
      const login = state.authorizeAs;
      if (!login || u.searchParams.get("client_id") !== clientId) return { status: 302, headers: { location: `${u.searchParams.get("redirect_uri")}?error=access_denied&state=${encodeURIComponent(u.searchParams.get("state") || "")}` } };
      const code = crypto.randomBytes(10).toString("hex");
      state.codes.set(code, login);
      return { status: 302, headers: { location: `${u.searchParams.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(u.searchParams.get("state") || "")}` } };
    }
    if (method === "POST" && p === "/login/oauth/access_token") {
      if (body.client_id !== clientId || body.client_secret !== clientSecret) return J(200, { error: "incorrect_client_credentials" });
      const login = state.codes.get(body.code);
      if (!login) return J(200, { error: "bad_verification_code" });
      state.codes.delete(body.code);
      const token = newToken("ghu");
      state.userTokens.set(token, login);
      return J(200, { access_token: token, token_type: "bearer", scope: "" });
    }
    if (method === "DELETE" && (m = p.match(/^\/applications\/([^/]+)\/token$/))) {
      const basic = auth.startsWith("Basic ") ? Buffer.from(auth.slice(6), "base64").toString() : "";
      if (basic !== `${clientId}:${clientSecret}` || decodeURIComponent(m[1]) !== clientId) return E(404, "Not Found");
      state.userTokens.delete(body.access_token);
      return { status: 204 };
    }

    // The App
    if (method === "POST" && (m = p.match(/^\/app\/installations\/(\d+)\/access_tokens$/))) {
      if (!verifyAppJwt(auth)) return E(401, "A JSON web token could not be decoded");
      const inst = state.installations.get(Number(m[1]));
      if (!inst || inst.deleted) return E(404, "Not Found");
      if (inst.suspended) return E(403, "This installation has been suspended");
      const ids = body.repository_ids || null;
      if (ids && ids.some((id) => !inst.repos.has(id))) return E(422, "There is at least one repository that does not exist or is not accessible to the parent installation.");
      const perms = body.permissions || { contents: "write", metadata: "read" };
      const token = newToken("ghs");
      state.instTokens.set(token, { installation: inst.id, repoIds: ids, perms, exp: state.now() + 3600_000 });
      return J(201, { token, expires_at: new Date(state.now() + 3600_000).toISOString(), permissions: perms });
    }

    // The user
    const userLogin = auth.startsWith("Bearer ") ? state.userTokens.get(auth.slice(7)) : null;
    if (p === "/user" || p.startsWith("/user/")) {
      if (!userLogin) return E(401, "Bad credentials");
      const user = state.users.get(userLogin);
      if (method === "GET" && p === "/user") return J(200, { id: user.id, login: user.login });
      if (method === "GET" && p === "/user/installations") {
        const list = [...user.access.keys()].map((id) => state.installations.get(id)).filter((i) => i && !i.deleted);
        return J(200, { total_count: list.length, installations: list.map((i) => ({ id: i.id, app_id: Number(appId), account: i.account, repository_selection: i.selection })) });
      }
      if (method === "GET" && (m = p.match(/^\/user\/installations\/(\d+)\/repositories$/))) {
        const inst = state.installations.get(Number(m[1]));
        const ids = user.access.get(Number(m[1]));
        if (!inst || !ids) return E(404, "Not Found");
        const page = Number(u.searchParams.get("page") || 1);
        const per = Number(u.searchParams.get("per_page") || 30);
        const all = [...ids].filter((id) => inst.repos.has(id)).map((id) => state.repos.get(id));
        return J(200, { total_count: all.length, repositories: all.slice((page - 1) * per, page * per).map((r) => ({ id: r.id, full_name: r.full_name, private: r.private })) });
      }
      return E(404, "Not Found");
    }

    // Installation-token endpoints
    const tok = instToken(auth);
    if (!tok) return E(401, "Bad credentials");
    const allowedRepo = (repo) => repo && tok.inst.repos.has(repo.id) && (!tok.repoIds || tok.repoIds.includes(repo.id));
    if (method === "GET" && p === "/installation/repositories") {
      const all = [...tok.inst.repos].map((id) => state.repos.get(id)).filter(allowedRepo);
      const page = Number(u.searchParams.get("page") || 1);
      const per = Number(u.searchParams.get("per_page") || 30);
      return J(200, { total_count: all.length, repositories: all.slice((page - 1) * per, page * per).map((r) => ({ id: r.id, full_name: r.full_name, private: r.private, default_branch: r.default_branch, size: r.size, description: null, archived: false })) });
    }
    if (method === "GET" && (m = p.match(/^\/repositories\/(\d+)$/))) {
      const repo = state.repos.get(Number(m[1]));
      if (!allowedRepo(repo)) return E(404, "Not Found");
      return J(200, { id: repo.id, full_name: repo.full_name, private: repo.private, default_branch: repo.default_branch });
    }
    if (!(m = p.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)$/))) return E(404, "Not Found");
    const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
    const repo = [...state.repos.values()].find((r) => r.full_name === full);
    if (!allowedRepo(repo)) return E(404, "Not Found");
    const rest = m[3];
    const contents = tok.perms.contents;
    if (!contents) return E(403, "Resource not accessible by integration");
    const write = method !== "GET";
    if (write && contents !== "write") return E(403, "Resource not accessible by integration");
    const commitJson = (sha) => {
      const c = state.objects.get(sha);
      return { sha, html_url: `https://github.test/${full}/commit/${sha}`, parents: c.parents.map((s) => ({ sha: s })), author: c.login ? { login: c.login } : null, commit: { message: c.message, author: c.author, tree: { sha: c.tree } } };
    };

    if (method === "GET" && rest.startsWith("/branches")) {
      const name = rest === "/branches" ? null : decodeURIComponent(rest.slice("/branches/".length));
      if (name !== null) {
        const sha = repo.refs.get(name);
        if (!sha) return E(404, "Branch not found");
        return J(200, { name, commit: commitJson(sha), protected: repo.protected.has(name) });
      }
      const page = Number(u.searchParams.get("page") || 1);
      const per = Number(u.searchParams.get("per_page") || 30);
      const list = [...repo.refs.entries()].map(([name, sha]) => ({ name, commit: { sha }, protected: repo.protected.has(name) }));
      return J(200, list.slice((page - 1) * per, page * per));
    }
    if (method === "GET" && (m = rest.match(/^\/git\/trees\/([^/]+)$/))) {
      let sha = decodeURIComponent(m[1]);
      if (repo.refs.has(sha)) sha = state.objects.get(repo.refs.get(sha)).tree;
      const t = state.objects.get(sha);
      if (!t || t.type !== "tree") return E(404, "Not Found");
      if (u.searchParams.get("recursive")) {
        const all = flatten(sha);
        const truncated = all.length > state.truncateAt;
        return J(200, { sha, tree: truncated ? all.slice(0, state.truncateAt) : all, truncated });
      }
      return J(200, { sha, tree: t.entries.map((e) => ({ path: e.name, mode: e.mode, type: e.type, sha: e.sha, size: e.type === "blob" ? state.objects.get(e.sha).content.length : undefined })), truncated: false });
    }
    if (method === "GET" && (m = rest.match(/^\/git\/blobs\/([0-9a-f]{40})$/))) {
      const b = state.objects.get(m[1]);
      if (!b || b.type !== "blob") return E(404, "Not Found");
      return J(200, { sha: m[1], size: b.content.length, encoding: "base64", content: b.content.toString("base64").replace(/(.{60})/g, "$1\n") });
    }
    if (method === "GET" && (m = rest.match(/^\/git\/commits\/([0-9a-f]{40})$/))) {
      const c = state.objects.get(m[1]);
      if (!c || c.type !== "commit" || ![...repo.refs.values()].some((h) => ancestors(h).has(m[1]))) return E(404, "Not Found");
      return J(200, { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((s) => ({ sha: s })), message: c.message });
    }
    if (method === "POST" && rest === "/git/trees") {
      const base = body.base_tree ? filesOf(body.base_tree) : new Map();
      const plain = {};
      for (const [p2, e] of base) plain[p2] = e.mode === "120000" ? { symlink: state.objects.get(e.sha).content.toString() } : e.type === "commit" ? { submodule: e.sha } : state.objects.get(e.sha).content;
      for (const t of body.tree || []) {
        if (typeof t.path !== "string" || t.path.startsWith("/") || t.path.split("/").some((s) => s === ".." || s === "." || s === "")) return E(422, "tree.path contains a malformed path component");
        if (t.sha === null) {
          if (!(t.path in plain)) return E(422, "GitRPC::BadObjectState");
          delete plain[t.path];
        } else if (typeof t.content === "string") plain[t.path] = t.content;
        else return E(422, "Invalid tree info");
      }
      return J(201, { sha: treeFromFiles(plain) });
    }
    if (method === "POST" && rest === "/git/commits") {
      if (!state.objects.has(body.tree)) return E(422, "Tree SHA does not exist");
      const sha = putCommit({ tree: body.tree, parents: body.parents || [], message: body.message, author: body.author ? { ...body.author, login: body.author.name } : undefined });
      return J(201, { sha, html_url: `https://github.test/${full}/commit/${sha}` });
    }
    if (method === "PATCH" && (m = rest.match(/^\/git\/refs\/heads\/(.+)$/))) {
      const name = m[1].split("/").map(decodeURIComponent).join("/");
      const cur = repo.refs.get(name);
      if (!cur) return E(422, "Reference does not exist");
      if (repo.protected.has(name)) return E(422, "Protected branch update failed for refs/heads/" + name);
      if (!body.force && !ancestors(body.sha).has(cur)) return E(422, "Update is not a fast forward");
      repo.refs.set(name, body.sha);
      return J(200, { ref: `refs/heads/${name}`, object: { sha: body.sha } });
    }
    if (method === "POST" && rest === "/git/refs") {
      const name = String(body.ref || "").replace(/^refs\/heads\//, "");
      if (repo.refs.has(name)) return E(422, "Reference already exists");
      if (!state.objects.has(body.sha)) return E(422, "Object does not exist");
      repo.refs.set(name, body.sha);
      return J(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === "GET" && (m = rest.match(/^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/))) {
      const [, base, head] = m;
      if (!state.objects.has(base) || !state.objects.has(head)) return E(404, "Not Found");
      const ha = ancestors(head);
      const ba = ancestors(base);
      const status = base === head ? "identical" : ha.has(base) ? "ahead" : ba.has(head) ? "behind" : "diverged";
      return J(200, { status, ahead_by: [...ha].filter((s) => !ba.has(s)).length, behind_by: [...ba].filter((s) => !ha.has(s)).length });
    }
    if (method === "GET" && rest === "/commits") {
      const start = repo.refs.get(u.searchParams.get("sha") || repo.default_branch);
      if (!start) return E(404, "Not Found");
      const list = [];
      let s = start;
      while (s) {
        list.push(s);
        s = state.objects.get(s).parents[0];
      }
      const page = Number(u.searchParams.get("page") || 1);
      const per = Number(u.searchParams.get("per_page") || 30);
      return J(200, list.slice((page - 1) * per, page * per).map(commitJson));
    }
    if (method === "GET" && (m = rest.match(/^\/commits\/([0-9a-f]{40})$/))) {
      const c = state.objects.get(m[1]);
      if (!c || c.type !== "commit") return E(404, "Not Found");
      const now = filesOf(c.tree);
      const before = c.parents[0] ? filesOf(state.objects.get(c.parents[0]).tree) : new Map();
      const files = [];
      let add = 0;
      let del = 0;
      for (const path of new Set([...now.keys(), ...before.keys()])) {
        const a = before.get(path);
        const b = now.get(path);
        if (a && b && a.sha === b.sha) continue;
        const al = a ? state.objects.get(a.sha).content.toString().split("\n") : [];
        const bl = b ? state.objects.get(b.sha).content.toString().split("\n") : [];
        const removed = al.filter((l) => !bl.includes(l));
        const added = bl.filter((l) => !al.includes(l));
        add += added.length;
        del += removed.length;
        files.push({ filename: path, status: !a ? "added" : !b ? "removed" : "modified", additions: added.length, deletions: removed.length, patch: `@@ -1,${al.length} +1,${bl.length} @@\n${removed.map((l) => "-" + l).join("\n")}\n${added.map((l) => "+" + l).join("\n")}` });
      }
      return J(200, { ...commitJson(m[1]), stats: { additions: add, deletions: del, total: add + del }, files });
    }
    return E(404, "Not Found");
  }

  /** A fetch() for the handler's unit tests. */
  async function fetchImpl(url, init = {}) {
    const headers = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = v;
    const body = init.body ? JSON.parse(init.body) : {};
    const r = await handle(init.method || "GET", url, headers, body);
    return new Response(r.status === 204 || r.status === 302 ? null : JSON.stringify(r.json), { status: r.status, headers: { "content-type": "application/json", ...(r.headers || {}) } });
  }

  /** An HTTP server for the browser test (API and web host on one port). */
  function listen(port) {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString();
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {}
      try {
        const r = await handle(req.method, req.url, req.headers, body);
        if (r.status === 204 || r.status === 302) return res.writeHead(r.status, r.headers || {}).end();
        res.writeHead(r.status, { "content-type": "application/json", ...(r.headers || {}) }).end(JSON.stringify(r.json));
      } catch (e) {
        res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ message: String(e && e.message) }));
      }
    });
    return new Promise((r) => server.listen(port, "127.0.0.1", () => r(server)));
  }

  return { state, handle, fetch: fetchImpl, listen, addUser, addRepo, addInstallation, grant, pushAs, fileAt, expireTokens, blobSha, putBlob };
}

module.exports = { createGitHub, blobSha };
