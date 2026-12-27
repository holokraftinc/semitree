/* eslint-disable */
/**
 * A stand-in for a Supabase project, for the accounts browser test.
 *
 * - Database: a throwaway local PostgreSQL with the Supabase shim and all the
 *   real migrations. Every REST, RPC and storage request runs as the `anon` or
 *   `authenticated` role with the caller's JWT claims, so Row Level Security,
 *   the triggers and the security-definer functions are the real ones.
 * - Auth: enough of the Supabase Auth API for the site's flows (email sign-up
 *   with confirmation, password sign-in, PKCE code exchange, Google via a fake
 *   consent redirect, password recovery, user update, sign-out). Emails are not
 *   sent; the test reads the last link from /__test/emails.
 * - Storage with resumable (TUS) uploads, and Realtime broadcasts on private topics.
 * - Faults: POST /__test/faults [{ match, action, times }] loses requests or answers (see FAULTS), for sync tests.
 *
 * Not a security boundary and never used outside the test.
 */
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { Pool } = require("pg");

const ROOT = path.resolve(__dirname, "../..");

// ------------------------------------------------------------------ database
function pgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const base = "/usr/lib/postgresql";
  const v = fs.existsSync(base) ? fs.readdirSync(base).sort((a, b) => Number(b) - Number(a))[0] : null;
  if (!v) throw new Error("PostgreSQL server binaries not found (set PG_BIN)");
  return path.join(base, v, "bin");
}

async function startDatabase() {
  const bin = pgBin();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "semitree-e2e-db-"));
  const asPg = process.getuid && process.getuid() === 0;
  const run = (cmd, args) => (asPg ? execFileSync("runuser", ["-u", "postgres", "--", path.join(bin, cmd), ...args], { stdio: "pipe" }) : execFileSync(path.join(bin, cmd), args, { stdio: "pipe" }));
  if (asPg) execFileSync("chown", ["postgres", work]);
  const port = 54000 + Math.floor(Math.random() * 900);
  run("initdb", ["-D", `${work}/data`, "-U", "postgres", "-A", "trust"]);
  run("pg_ctl", ["-D", `${work}/data`, "-o", `-p ${port} -k ${work} -c listen_addresses=''`, "-l", `${work}/log`, "-w", "start"]);
  const url = `postgresql://postgres@/postgres?host=${work}&port=${port}`;
  // Migrations, then the course content (quizzes need it since they are served by the database, migration 17).
  const files = [
    path.join(ROOT, "supabase/local/supabase-shim.sql"),
    ...fs.readdirSync(path.join(ROOT, "supabase/migrations")).sort().map((f) => path.join(ROOT, "supabase/migrations", f)),
    path.join(ROOT, "supabase/seed/course_content.sql"),
  ];
  for (const f of files) {
    const r = spawnSync(process.env.PG_BIN ? path.join(bin, "psql") : "psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-X", "-f", f], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`migration ${path.basename(f)} failed: ${r.stderr}`);
  }
  const pool = new Pool({ host: work, port, user: "postgres", database: "postgres", max: 8 });
  const stop = async () => {
    await pool.end().catch(() => {});
    try {
      run("pg_ctl", ["-D", `${work}/data`, "-m", "immediate", "stop"]);
    } catch {}
    fs.rmSync(work, { recursive: true, force: true });
  };
  return { pool, stop };
}

// ------------------------------------------------------------------ helpers
const b64u = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function jwt(claims) {
  return `${b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64u(JSON.stringify(claims))}.${b64u(crypto.randomBytes(32))}`;
}
function claimsOf(req) {
  const h = req.headers.authorization || "";
  const t = h.startsWith("Bearer ") ? h.slice(7) : "";
  try {
    const c = JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());
    if (c.role === "authenticated" && c.exp * 1000 > Date.now() && sessions.has(c.session_id)) return c;
  } catch {}
  return { role: "anon" };
}
const IDENT = /^[a-z_][a-z0-9_]*$/;
const send = (res, status, body, headers = {}) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS", "access-control-expose-headers": "*" };
  if (body === undefined) return res.writeHead(status, { ...cors, ...headers }).end();
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, { ...cors, "content-type": isBuf ? headers["content-type"] || "application/octet-stream" : "application/json", ...headers }).end(isBuf ? body : JSON.stringify(body));
};
const readBody = (req) =>
  new Promise((r) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => r(Buffer.concat(chunks)));
  });
const json = (buf) => {
  try {
    return buf.length ? JSON.parse(buf.toString()) : {};
  } catch {
    return {};
  }
};

// ------------------------------------------------------------------ auth state
const passwords = new Map(); // email -> password
const sessions = new Map(); // session_id -> user id
const refreshTokens = new Map(); // refresh token -> session_id
const reused = new Map(); // spent refresh token -> { at, sid of the session it became }
const codes = new Map(); // auth code -> { userId, challenge, type }
const emails = []; // { to, kind, link, code? }
const otps = new Map(); // email or phone -> { code, at, tries }
const texts = []; // { to, code } SMS stand-in (phone sign-in is off on the site unless switched on)
const unconfirmed = new Set(); // user ids
const authLog = [];
const issued = []; // every token and one-time code given out, to look for where they must not be
// Edge Functions a test runs for real (name -> async (Request, { userIdFor, rpc }) => Response). See registerFunction.
const functions = new Map();

function createServer(pool, { confirmEmail = true } = {}) {
  async function asRole(claims, fn) {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(`set local role ${claims.role === "authenticated" ? "authenticated" : "anon"}`);
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      const out = await fn(c);
      await c.query("commit");
      return out;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  const pgError = (res, e) => {
    const code = e.code || "XX000";
    const status = code === "42501" ? 403 : code === "23505" ? 409 : code.startsWith("23") || code.startsWith("22") ? 400 : code === "P0001" ? 400 : 500;
    return send(res, status, { code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
  };

  async function userRow(id) {
    const r = await pool.query("select id, email, raw_user_meta_data from auth.users where id = $1", [id]);
    return r.rows[0];
  }
  async function userJson(id) {
    const u = await userRow(id);
    if (!u) return null;
    const meta = u.raw_user_meta_data || {};
    const providers = meta.__providers || ["email"];
    return {
      id: u.id,
      aud: "authenticated",
      role: "authenticated",
      email: u.email,
      email_confirmed_at: unconfirmed.has(u.id) ? null : new Date().toISOString(),
      app_metadata: { provider: providers[0], providers },
      user_metadata: Object.fromEntries(Object.entries(meta).filter(([k]) => !k.startsWith("__"))),
      identities: providers.map((p) => ({ id: u.id, provider: p, identity_id: crypto.randomUUID() })),
      created_at: new Date().toISOString(),
    };
  }
  async function sessionFor(userId) {
    const sid = crypto.randomUUID();
    sessions.set(sid, userId);
    const u = await userRow(userId);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const access_token = jwt({ sub: userId, role: "authenticated", aud: "authenticated", email: u.email, exp, session_id: sid });
    const refresh_token = b64u(crypto.randomBytes(16));
    refreshTokens.set(refresh_token, sid);
    issued.push(access_token, refresh_token);
    return { access_token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token, user: await userJson(userId) };
  }
  async function createUser(email, password, meta, providers) {
    const id = crypto.randomUUID();
    await pool.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [id, email, { ...meta, __providers: providers }]);
    if (password) passwords.set(email, password);
    return id;
  }
  const findUser = async (email) => (await pool.query("select id from auth.users where lower(email) = lower($1)", [email])).rows[0]?.id;
  const issueCode = (userId, challenge, type) => {
    const code = crypto.randomUUID();
    codes.set(code, { userId, challenge, type });
    issued.push(code);
    return code;
  };
  const withQuery = (url, params) => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
  };

  async function auth(req, res, url, body) {
    const p = url.pathname.replace(/^\/auth\/v1/, "");
    authLog.push(`${req.method} ${p}${url.searchParams.get("grant_type") ? `?${url.searchParams.get("grant_type")}` : ""}${url.searchParams.get("scope") ? ` scope=${url.searchParams.get("scope")}` : ""}`);
    if (p === "/settings") return send(res, 200, { external: { google: true, email: true, phone: process.env.MOCK_SMS === "on" }, disable_signup: false, mailer_autoconfirm: !confirmEmail });
    if (p === "/signup" && req.method === "POST") {
      const { email, password, code_challenge } = body;
      if (!password || password.length < 6) return send(res, 422, { code: "weak_password", msg: "Password should be at least 6 characters." });
      if (await findUser(email)) {
        // Real Supabase with confirmations on: an obfuscated user, no email, no error.
        return send(res, 200, { id: crypto.randomUUID(), email, identities: [], aud: "authenticated", role: "authenticated" });
      }
      const id = await createUser(email, password, body.data || {}, ["email"]);
      if (!confirmEmail) return send(res, 200, await sessionFor(id));
      unconfirmed.add(id);
      const redirect = url.searchParams.get("redirect_to") || body.email_redirect_to || body.redirect_to;
      emails.push({ to: email, kind: "confirm", link: withQuery(redirect, { code: issueCode(id, code_challenge, "signup") }) });
      return send(res, 200, await userJson(id));
    }
    if (p === "/resend" && req.method === "POST") {
      const id = await findUser(body.email);
      if (id && unconfirmed.has(id)) emails.push({ to: body.email, kind: "confirm", link: withQuery(url.searchParams.get("redirect_to") || "http://localhost/", { code: issueCode(id, body.code_challenge, "signup") }) });
      return send(res, 200, {});
    }
    if (p === "/recover" && req.method === "POST") {
      const id = await findUser(body.email);
      if (id) emails.push({ to: body.email, kind: "recovery", link: withQuery(url.searchParams.get("redirect_to"), { code: issueCode(id, body.code_challenge, "recovery") }) });
      return send(res, 200, {});
    }
    if (p === "/otp" && req.method === "POST") {
      // Email (or phone) one-time code. Like Supabase, the email also carries a sign-in link (PKCE code).
      const target = body.email || body.phone;
      if (!target) return send(res, 400, { code: "validation_failed", msg: "email or phone required" });
      if (body.phone && process.env.MOCK_SMS !== "on") return send(res, 400, { code: "phone_provider_disabled", msg: "Unsupported phone provider" });
      let id = body.email ? await findUser(body.email) : (await pool.query("select id from auth.users where phone = $1", [body.phone]).catch(() => ({ rows: [] }))).rows[0]?.id;
      if (!id) {
        if (body.create_user === false) return send(res, 422, { code: "otp_disabled", msg: "Signups not allowed for otp" });
        id = body.email ? await createUser(body.email, null, body.data || {}, ["email"]) : await createUser(`${body.phone.replace(/\D/g, "")}@phone.test`, null, {}, ["phone"]);
      }
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      otps.set(String(target).toLowerCase(), { code, at: Date.now(), tries: 0, id });
      if (body.email) {
        const redirect = url.searchParams.get("redirect_to") || body.email_redirect_to || "http://localhost/";
        emails.push({ to: body.email, kind: "otp", code, link: withQuery(redirect, { code: issueCode(id, body.code_challenge, "magiclink") }) });
      } else texts.push({ to: body.phone, code });
      return send(res, 200, {});
    }
    if (p === "/verify" && req.method === "POST") {
      const target = String(body.email || body.phone || "").toLowerCase();
      const o = otps.get(target);
      if (!o || Date.now() - o.at > 10 * 60 * 1000 || o.code !== body.token) {
        if (o && ++o.tries >= 5) otps.delete(target);
        return send(res, 403, { code: "otp_expired", msg: "Token has expired or is invalid" });
      }
      otps.delete(target);
      unconfirmed.delete(o.id);
      return send(res, 200, await sessionFor(o.id));
    }
    if (p === "/authorize" && req.method === "GET") {
      // Fake Google consent: always signs in as the Google test user.
      const redirect = url.searchParams.get("redirect_to");
      if (url.searchParams.get("provider") !== "google") return send(res, 400, { msg: "provider" });
      const email = "google.learner@example.test";
      let id = await findUser(email);
      if (!id) id = await createUser(email, null, { full_name: "Gita Learner", given_name: "Gita", family_name: "Learner", avatar_url: null }, ["google"]);
      const code = issueCode(id, url.searchParams.get("code_challenge"), "oauth");
      res.writeHead(302, { location: withQuery(redirect, { code }) }).end();
      return;
    }
    if (p === "/token" && req.method === "POST") {
      const grant = url.searchParams.get("grant_type");
      if (grant === "password") {
        const id = await findUser(body.email);
        if (!id || passwords.get(body.email) !== body.password) return send(res, 400, { code: "invalid_credentials", error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials" });
        if (unconfirmed.has(id)) return send(res, 400, { code: "email_not_confirmed", msg: "Email not confirmed" });
        return send(res, 200, await sessionFor(id));
      }
      if (grant === "pkce") {
        const c = codes.get(body.auth_code);
        codes.delete(body.auth_code);
        if (!c) return send(res, 404, { code: "flow_state_not_found", msg: "invalid flow state, no valid flow state found" });
        const expected = b64u(crypto.createHash("sha256").update(body.code_verifier || "").digest());
        if (c.challenge && c.challenge !== expected) return send(res, 400, { code: "bad_code_verifier", msg: "code challenge does not match previously saved code verifier" });
        if (c.type === "signup") unconfirmed.delete(c.userId);
        return send(res, 200, await sessionFor(c.userId));
      }
      if (grant === "refresh_token") {
        // Like Supabase, a refresh token may be reused for a few seconds (two tabs refreshing at once).
        const used = reused.get(body.refresh_token);
        if (used && Date.now() - used.at < 10000 && sessions.has(used.sid)) return send(res, 200, await sessionFor(sessions.get(used.sid)));
        const sid = refreshTokens.get(body.refresh_token);
        if (!sid || !sessions.has(sid)) return send(res, 400, { code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
        const uid = sessions.get(sid);
        refreshTokens.delete(body.refresh_token);
        if (!(await userRow(uid))) return send(res, 403, { code: "user_not_found", msg: "User not found" });
        const fresh = await sessionFor(uid);
        reused.set(body.refresh_token, { at: Date.now(), sid: refreshTokens.get(fresh.refresh_token) });
        sessions.delete(sid);
        return send(res, 200, fresh);
      }
      return send(res, 400, { msg: "unsupported grant" });
    }
    const c = claimsOf(req);
    if (p === "/user" && (req.method === "GET" || req.method === "PUT")) {
      if (c.role !== "authenticated") return send(res, 401, { code: "no_authorization", msg: "This endpoint requires a valid Bearer token" });
      const u = await userRow(c.sub);
      if (!u) return send(res, 403, { code: "user_not_found", msg: "User from sub claim in JWT does not exist" });
      if (req.method === "PUT" && body.password) {
        if (passwords.get(u.email) === body.password) return send(res, 422, { code: "same_password", msg: "New password should be different from the old password." });
        passwords.set(u.email, body.password);
        const meta = u.raw_user_meta_data || {};
        const providers = meta.__providers || ["email"];
        if (!providers.includes("email")) await pool.query("update auth.users set raw_user_meta_data = $2 where id = $1", [u.id, { ...meta, __providers: [...providers, "email"] }]);
      }
      return send(res, 200, await userJson(c.sub));
    }
    if (p === "/logout" && req.method === "POST") {
      if (c.role === "authenticated") {
        if (url.searchParams.get("scope") === "global") for (const [sid, uid] of sessions) uid === c.sub && sessions.delete(sid);
        else sessions.delete(c.session_id);
      }
      return send(res, 204);
    }
    return send(res, 404, { msg: `mock auth: ${req.method} ${p} not implemented` });
  }

  // ---------------------------------------------------------------- REST (PostgREST subset)
  function parseSelect(s) {
    if (!s || s === "*") return "*";
    const cols = s.split(",").map((x) => x.trim()).filter(Boolean);
    for (const col of cols) if (!IDENT.test(col)) throw Object.assign(new Error(`bad column ${col}`), { code: "42703" });
    return cols.map((x) => `"${x}"`).join(", ");
  }
  function parseFilters(params, values) {
    const where = [];
    for (const [k, v] of params) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
      if (!IDENT.test(k)) throw Object.assign(new Error(`bad filter ${k}`), { code: "42703" });
      const dot = v.indexOf(".");
      let op = v.slice(0, dot);
      let arg = v.slice(dot + 1);
      // not.<op>.<value> (e.g. not.is.null) negates the condition.
      const negate = op === "not";
      if (negate) {
        const d2 = arg.indexOf(".");
        op = arg.slice(0, d2);
        arg = arg.slice(d2 + 1);
      }
      const ops = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
      let cond;
      if (ops[op]) {
        values.push(arg);
        cond = `"${k}"::text ${ops[op]} $${values.length}`;
      } else if (op === "is") cond = `"${k}" is ${arg === "null" ? "null" : arg === "true" ? "true" : "false"}`;
      else if (op === "in") {
        const items = arg.replace(/^\(|\)$/g, "").split(",");
        const ph = items.map((it) => (values.push(it.replace(/^"|"$/g, "")), `$${values.length}`));
        cond = `"${k}"::text in (${ph.join(",")})`;
      } else throw Object.assign(new Error(`unsupported operator ${op}`), { code: "PGRST100" });
      where.push(negate ? `not (${cond})` : cond);
    }
    return where.length ? ` where ${where.join(" and ")}` : "";
  }
  function parseOrder(o) {
    if (!o) return "";
    return (
      " order by " +
      o
        .split(",")
        .map((part) => {
          const [col, dir, nulls] = part.split(".");
          if (!IDENT.test(col)) throw Object.assign(new Error("bad order"), { code: "42703" });
          return `"${col}" ${dir === "desc" ? "desc" : "asc"}${nulls === "nullslast" ? " nulls last" : nulls === "nullsfirst" ? " nulls first" : ""}`;
        })
        .join(", ")
    );
  }
  const wantsObject = (req) => (req.headers.accept || "").includes("application/vnd.pgrst.object+json");
  function reply(req, res, rows, status = 200) {
    if (wantsObject(req)) {
      if (rows.length !== 1) return send(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `The result contains ${rows.length} rows` });
      return send(res, status, rows[0]);
    }
    return send(res, status, rows);
  }

  // Native array columns (e.g. smallint[]) take a Postgres array literal; jsonb columns take JSON.
  const arrayCache = new Map();
  async function arrayColumns(c, table) {
    if (!arrayCache.has(table)) {
      const r = await c.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 and data_type = 'ARRAY'", [table]);
      arrayCache.set(table, new Set(r.rows.map((x) => x.column_name)));
    }
    return arrayCache.get(table);
  }
  const pgArray = (a) => `{${a.map((v) => (typeof v === "number" ? String(v) : `"${String(v).replace(/(["\\])/g, "\\$1")}"`)).join(",")}}`;

  async function rest(req, res, url, body, claims) {
    const p = url.pathname.replace(/^\/rest\/v1\//, "");
    if (p.startsWith("rpc/")) {
      const fn = p.slice(4);
      if (!IDENT.test(fn)) return send(res, 404, {});
      const args = req.method === "GET" ? Object.fromEntries(url.searchParams) : body;
      const names = Object.keys(args).filter((k) => IDENT.test(k));
      const call = `public."${fn}"(${names.map((k, i) => `"${k}" => $${i + 1}`).join(", ")})`;
      // Answer only after the commit, as PostgREST does: a test that reads the row once the page says "saved" must see it.
      return asRole(claims, async (c) => {
        // Like PostgREST: a JSON array for a Postgres array argument (uuid[], text[]) becomes that array; any other
        // object or array is passed as JSON.
        const argTypes = await c.query(
          "select a.name, t.typcategory from pg_proc p, unnest(p.proargnames, p.proargtypes::oid[]) as a(name, oid) join pg_type t on t.oid = a.oid where p.proname = $1 and p.pronamespace = 'public'::regnamespace",
          [fn],
        );
        const isArray = new Set(argTypes.rows.filter((r) => r.typcategory === "A").map((r) => r.name));
        const values = names.map((k) => (Array.isArray(args[k]) && isArray.has(k) ? args[k] : args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
        const info = await c.query("select p.proretset, t.typname, t.typtype from pg_proc p join pg_type t on t.oid = p.prorettype where p.proname = $1 and p.pronamespace = 'public'::regnamespace limit 1", [fn]);
        const ret = info.rows[0];
        if (!ret) return () => send(res, 404, { code: "PGRST202", message: `function ${fn} not found` });
        if (ret.proretset || ret.typtype === "c") {
          const r = await c.query(`select * from ${call}`, values);
          return ret.proretset ? () => reply(req, res, r.rows) : () => send(res, 200, r.rows[0] ?? null);
        }
        if (ret.typname === "void") {
          await c.query(`select ${call}`, values);
          return () => send(res, 200, null);
        }
        const r = await c.query(`select ${call} as v`, values);
        return () => send(res, 200, r.rows[0].v);
      }).then(
        (answer) => answer(),
        (e) => pgError(res, e),
      );
    }
    if (!IDENT.test(p)) return send(res, 404, {});
    const table = `public."${p}"`;
    const values = [];
    try {
      if (req.method === "GET") {
        const where = parseFilters(url.searchParams, values);
        const limit = url.searchParams.get("limit") ? ` limit ${Number(url.searchParams.get("limit")) | 0}` : "";
        const sql = `select ${parseSelect(url.searchParams.get("select"))} from ${table}${where}${parseOrder(url.searchParams.get("order"))}${limit}`;
        const rows = await asRole(claims, (c) => c.query(sql, values).then((r) => r.rows));
        return reply(req, res, rows);
      }
      const returning = (req.headers.prefer || "").includes("return=representation") ? ` returning ${parseSelect(url.searchParams.get("select"))}` : "";
      if (req.method === "POST") {
        const list = Array.isArray(body) ? body : [body];
        const rows = await asRole(claims, async (c) => {
          const out = [];
          for (const row of list) {
            const cols = Object.keys(row).filter((k) => IDENT.test(k));
            const arr = await arrayColumns(c, p);
            const vals = cols.map((k) => (Array.isArray(row[k]) && arr.has(k) ? pgArray(row[k]) : row[k] !== null && typeof row[k] === "object" ? JSON.stringify(row[k]) : row[k]));
            // PostgREST upsert: ?on_conflict=a,b with Prefer: resolution=merge-duplicates
            const oc = url.searchParams.get("on_conflict");
            const ocCols = oc ? oc.split(",") : [];
            const conflict = oc && (req.headers.prefer || "").includes("resolution=merge-duplicates") && ocCols.every((x) => IDENT.test(x))
              ? ` on conflict (${ocCols.map((x) => `"${x}"`).join(", ")}) do update set ${cols.filter((k) => !ocCols.includes(k)).map((k) => `"${k}" = excluded."${k}"`).join(", ")}`
              : "";
            const sql = `insert into ${table} (${cols.map((x) => `"${x}"`).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})${conflict}${returning}`;
            const r = await c.query(sql, vals);
            out.push(...r.rows);
          }
          return out;
        });
        return returning ? reply(req, res, rows, 201) : send(res, 201);
      }
      if (req.method === "PATCH") {
        const cols = Object.keys(body).filter((k) => IDENT.test(k));
        for (const k of cols) values.push(body[k] !== null && typeof body[k] === "object" ? JSON.stringify(body[k]) : body[k]);
        const set = cols.map((k, i) => `"${k}" = $${i + 1}`).join(", ");
        const where = parseFilters(url.searchParams, values);
        const rows = await asRole(claims, (c) => c.query(`update ${table} set ${set}${where}${returning}`, values).then((r) => r.rows));
        return returning ? reply(req, res, rows) : send(res, 204);
      }
      if (req.method === "DELETE") {
        const where = parseFilters(url.searchParams, values);
        const rows = await asRole(claims, (c) => c.query(`delete from ${table}${where}${returning}`, values).then((r) => r.rows));
        return returning ? reply(req, res, rows) : send(res, 204);
      }
    } catch (e) {
      return pgError(res, e);
    }
    return send(res, 405, {});
  }

  // ---------------------------------------------------------------- Edge Function stand-in
  // The real capture-location function (supabase/functions) looks up the caller's IP. Here every lookup "finds"
  // the same place, or fails when the test sets geoFails, and the result goes through the real
  // record_ip_location() so the consent and snapshot rules are the database's.
  const geo = { fails: false, calls: 0 };
  async function captureLocation(req, res, body, claims) {
    if (req.method === "OPTIONS") return send(res, 204);
    if (claims.role !== "authenticated") return send(res, 401, { error: "sign_in_required" });
    geo.calls++;
    const refresh = body && body.refresh === true;
    const row = (await pool.query("select consent, location_collected_at from public.student_locations where user_id = $1", [claims.sub])).rows[0];
    if (!row || row.consent !== "granted") return send(res, 409, { stored: false, reason: "no_consent" });
    if (row.location_collected_at && !refresh) return send(res, 200, { stored: false, reason: "already_collected" });
    const loc = geo.fails ? null : { code: "IN", country: "India", region: "Karnataka", city: "Bengaluru", tz: "Asia/Kolkata" };
    const r = await pool.query("select public.record_ip_location($1, $2, $3, $4, $5, $6, $7, $8) as v", [claims.sub, loc ? "ok" : "failed", loc?.code ?? null, loc?.country ?? null, loc?.region ?? null, loc?.city ?? null, loc?.tz ?? null, !!refresh]);
    const v = r.rows[0].v;
    return send(res, 200, { stored: v.stored, reason: v.reason, location: v.stored && loc ? { country: loc.country, region: loc.region, city: loc.city, timezone: loc.tz } : null });
  }

  // ---------------------------------------------------------------- storage
  const files = new Map(); // bucket/path -> { type, data }
  const signed = new Map(); // token -> bucket/path
  function parseMultipartFile(body, boundary) {
    const sep = Buffer.from(`--${boundary}`);
    let start = body.indexOf(sep);
    while (start >= 0) {
      const next = body.indexOf(sep, start + sep.length);
      if (next < 0) break;
      const part = body.subarray(start + sep.length + 2, next - 2);
      const headEnd = part.indexOf("\r\n\r\n");
      const head = part.subarray(0, headEnd).toString();
      if (/filename=/.test(head)) return { type: (head.match(/content-type:\s*([^\r\n]+)/i) || [])[1] || "application/octet-stream", data: part.subarray(headEnd + 4) };
      start = next;
    }
    return null;
  }
  // Resumable uploads (TUS 1.0, as Supabase Storage has them): POST opens one, PATCH adds up to 6 MB, HEAD says how far it is.
  const uploads = new Map(); // id -> { bucket, name, type, size, data, owner, expires }
  async function resumable(req, res, url, raw, claims) {
    const tus = { "tus-resumable": "1.0.0" };
    if (claims.role !== "authenticated") return send(res, 403, { statusCode: "403", error: "Unauthorized", message: "jwt expired" }, tus);
    const id = url.pathname.split("/upload/resumable")[1].replace(/^\//, "");
    if (req.method === "POST" && !id) {
      const meta = Object.fromEntries((req.headers["upload-metadata"] || "").split(",").map((x) => x.trim().split(" ")).map(([k, v]) => [k, Buffer.from(v || "", "base64").toString()]));
      const size = Number(req.headers["upload-length"]);
      const b = (await pool.query("select file_size_limit, allowed_mime_types from storage.buckets where id = $1", [meta.bucketName])).rows[0];
      if (!b) return send(res, 404, { message: "Bucket not found" }, tus);
      if (b.allowed_mime_types && !b.allowed_mime_types.includes(meta.contentType)) return send(res, 415, { message: "mime type is not supported" }, tus);
      if (b.file_size_limit && size > b.file_size_limit) return send(res, 413, { message: "Maximum size exceeded" }, tus);
      if ((await pool.query("select 1 from storage.objects where bucket_id = $1 and name = $2", [meta.bucketName, meta.objectName])).rowCount) return send(res, 409, { message: "The resource already exists" }, tus);
      // Whether the caller may store it is checked now, as the real service does, and again when it is complete.
      try {
        await asRole(claims, async (c) => {
          await c.query("insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)", [meta.bucketName, meta.objectName, claims.sub]);
          throw Object.assign(new Error("undo"), { code: "undo" });
        });
      } catch (e) {
        if (e.code !== "undo") return send(res, 403, { statusCode: "403", error: "Unauthorized", message: e.message }, tus);
      }
      const uid = crypto.randomBytes(12).toString("hex");
      uploads.set(uid, { bucket: meta.bucketName, name: meta.objectName, type: meta.contentType, size, data: Buffer.alloc(0), owner: claims.sub, expires: Date.now() + 86400000 });
      return send(res, 201, undefined, { ...tus, location: `http://${req.headers.host}/storage/v1/upload/resumable/${uid}` });
    }
    const u = uploads.get(id);
    if (!u || u.owner !== claims.sub || u.expires < Date.now()) return send(res, 404, { message: "The upload could not be found" }, tus);
    if (req.method === "HEAD") return send(res, 200, undefined, { ...tus, "upload-offset": String(u.data.length), "upload-length": String(u.size), "cache-control": "no-store" });
    if (req.method === "PATCH") {
      if (Number(req.headers["upload-offset"]) !== u.data.length) return send(res, 409, { message: "Upload-Offset conflict" }, tus);
      if (raw.length > 6 * 1024 * 1024) return send(res, 413, { message: "Chunk too large" }, tus);
      u.data = Buffer.concat([u.data, raw]);
      if (u.data.length === u.size) {
        await asRole(claims, (c) => c.query("insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, $3, $4)", [u.bucket, u.name, claims.sub, JSON.stringify({ size: u.size, mimetype: u.type })]));
        files.set(`${u.bucket}/${u.name}`, { type: u.type, data: u.data });
      }
      return send(res, 204, undefined, { ...tus, "upload-offset": String(u.data.length) });
    }
    return send(res, 405, {}, tus);
  }

  async function storage(req, res, url, raw, claims) {
    const p = decodeURIComponent(url.pathname.replace(/^\/storage\/v1\//, ""));
    try {
      let m;
      if (req.method === "GET" && (m = p.match(/^object\/public\/([^/]+)\/(.+)$/))) {
        const pub = await pool.query("select public from storage.buckets where id = $1", [m[1]]);
        const f = files.get(`${m[1]}/${m[2]}`);
        if (!pub.rows[0]?.public || !f) return send(res, 404, { message: "Object not found" });
        return send(res, 200, f.data, { "content-type": f.type });
      }
      // Signed links for private files (only objects the caller may read get one).
      if (req.method === "POST" && (m = p.match(/^object\/sign\/([^/]+)$/))) {
        const { paths = [] } = json(raw);
        const ok = await asRole(claims, (c) => c.query("select name from storage.objects where bucket_id = $1 and name = any($2)", [m[1], paths]).then((r) => new Set(r.rows.map((x) => x.name))));
        return send(
          res,
          200,
          paths.map((path) => {
            if (!ok.has(path)) return { path, signedURL: null, error: "Either the object does not exist or you do not have access to it" };
            const token = crypto.randomBytes(12).toString("hex");
            signed.set(token, `${m[1]}/${path}`);
            return { path, signedURL: `/object/sign/${m[1]}/${path}?token=${token}`, error: null };
          }),
        );
      }
      if (req.method === "GET" && (m = p.match(/^object\/sign\/([^/]+)\/(.+)$/))) {
        const key = `${m[1]}/${m[2]}`;
        const f = signed.get(url.searchParams.get("token") || "") === key ? files.get(key) : null;
        if (!f) return send(res, 400, { message: "Invalid signature" });
        return send(res, 200, f.data, { "content-type": f.type });
      }
      // An authenticated download (storage-js download()): the caller's storage policies decide.
      if (req.method === "GET" && (m = p.match(/^object\/(?:authenticated\/)?([^/]+)\/(.+)$/)) && !["public", "sign", "list"].includes(m[1])) {
        const readable = await asRole(claims, (c) => c.query("select 1 from storage.objects where bucket_id = $1 and name = $2", [m[1], m[2]]).then((r) => r.rowCount === 1));
        const f = files.get(`${m[1]}/${m[2]}`);
        if (!readable || !f) return send(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
        return send(res, 200, f.data, { "content-type": f.type });
      }
      if (req.method === "POST" && p === "object/copy") {
        const { bucketId, sourceKey, destinationKey } = json(raw);
        const readable = await asRole(claims, (c) => c.query("select 1 from storage.objects where bucket_id = $1 and name = $2", [bucketId, sourceKey]).then((r) => r.rowCount === 1));
        const f = files.get(`${bucketId}/${sourceKey}`);
        if (!readable || !f) return send(res, 404, { statusCode: "404", error: "not_found", message: "Object not found" });
        await asRole(claims, (c) => c.query("insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)", [bucketId, destinationKey, claims.sub ?? null]));
        files.set(`${bucketId}/${destinationKey}`, f);
        return send(res, 200, { Key: `${bucketId}/${destinationKey}` });
      }
      if (req.method === "POST" && (m = p.match(/^object\/list\/([^/]+)$/))) {
        const { prefix = "" } = json(raw);
        const rows = await asRole(claims, (c) => c.query("select id, name from storage.objects where bucket_id = $1 and name like $2", [m[1], `${prefix.replace(/\/$/, "")}/%`]).then((r) => r.rows));
        return send(res, 200, rows.map((r) => ({ id: r.id, name: r.name.slice(prefix.replace(/\/$/, "").length + 1) })));
      }
      if (req.method === "POST" && (m = p.match(/^object\/([^/]+)\/(.+)$/))) {
        const [, bucket, name] = m;
        const b = await pool.query("select file_size_limit, allowed_mime_types from storage.buckets where id = $1", [bucket]);
        if (!b.rows[0]) return send(res, 404, { statusCode: "404", error: "Bucket not found", message: "Bucket not found" });
        let type = req.headers["content-type"] || "application/octet-stream";
        // storage-js sends a Blob as multipart form data: take the file part and its own type.
        const mp = type.match(/^multipart\/form-data;\s*boundary=(.+)$/);
        if (mp) {
          const file = parseMultipartFile(raw, mp[1]);
          if (!file) return send(res, 400, { statusCode: "400", error: "invalid", message: "no file in form" });
          type = file.type;
          raw = file.data;
        }
        if (b.rows[0].allowed_mime_types && !b.rows[0].allowed_mime_types.includes(type)) return send(res, 415, { statusCode: "415", error: "invalid_mime_type", message: `mime type ${type} is not supported` });
        if (b.rows[0].file_size_limit && raw.length > b.rows[0].file_size_limit) return send(res, 413, { statusCode: "413", error: "Payload too large", message: "The object exceeded the maximum allowed size" });
        // As the real service answers a name that is taken.
        if ((await pool.query("select 1 from storage.objects where bucket_id = $1 and name = $2", [bucket, name])).rowCount) return send(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
        // Like Supabase Storage, the object row records the stored size and type.
        await asRole(claims, (c) => c.query("insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, $3, $4)", [bucket, name, claims.sub ?? null, JSON.stringify({ size: raw.length, mimetype: type })]));
        files.set(`${bucket}/${name}`, { type, data: raw });
        return send(res, 200, { Key: `${bucket}/${name}`, Id: crypto.randomUUID() });
      }
      if (req.method === "DELETE" && (m = p.match(/^object\/([^/]+)$/))) {
        const { prefixes = [] } = json(raw);
        const rows = await asRole(claims, (c) => c.query("delete from storage.objects where bucket_id = $1 and name = any($2) returning name", [m[1], prefixes]).then((r) => r.rows));
        for (const r of rows) files.delete(`${m[1]}/${r.name}`);
        return send(res, 200, rows.map((r) => ({ name: r.name })));
      }
    } catch (e) {
      return send(res, e.code === "42501" ? 403 : 400, { statusCode: e.code === "42501" ? "403" : "400", error: "Unauthorized", message: e.message });
    }
    return send(res, 404, { message: `mock storage: ${req.method} ${p} not implemented` });
  }

  // ---------------------------------------------------------------- real Edge Functions
  // The function gets a WHATWG Request and two helpers standing in for its Supabase client: userIdFor (the same session
  // check as every other mock route) and rpc (calls a public function as service_role, with named arguments).
  async function runFunction(fn, req, res, raw) {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const bodyless = req.method === "GET" || req.method === "HEAD";
    const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, body: bodyless ? undefined : raw });
    const userIdFor = async (token) => {
      const c = claimsOf({ headers: { authorization: `Bearer ${token}` } });
      return c.role === "authenticated" ? c.sub : null;
    };
    const rpc = async (name, args) => {
      if (!IDENT.test(name)) throw new Error("bad function name");
      const keys = Object.keys(args).filter((k) => IDENT.test(k));
      const values = keys.map((k) => {
        const v = args[k];
        const plainArray = Array.isArray(v) && v.every((x) => typeof x !== "object");
        if (v && typeof v === "object" && !plainArray) return JSON.stringify(v);
        return v === undefined ? null : v;
      });
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("set local role service_role");
        const r = await c.query(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as v`, values);
        await c.query("commit");
        return r.rows[0].v;
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    };
    const out = await fn(request, { userIdFor, rpc });
    const h = {};
    out.headers.forEach((v, k) => (h[k] = v));
    // The browser calls from the site's origin: keep the function's own CORS answer.
    res.writeHead(out.status, h).end(Buffer.from(await out.arrayBuffer()));
  }

  // ---------------------------------------------------------------- faults
  // What a network does: "lose-request" drops the connection before anything happened, "lose-answer" after it was done,
  // "cut-body" when half of the request has arrived. "error" answers 503, "signed-out" 401, "refuse" 403. "corrupt" changes a
  // letter of the answer on its way.
  const FAULTS = ["lose-request", "lose-answer", "cut-body", "error", "signed-out", "refuse", "corrupt"];
  // The last requests, for tests of what is sent and what isn't. /__test/requests gives them and starts anew.
  let requests = [];
  let faults = [];
  const faultFor = (url) => {
    const f = faults.find((x) => x.times > 0 && url.includes(x.match));
    if (f) f.times--;
    return f?.action ?? null;
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, "http://mock");
    if (url.pathname === "/__test/faults") {
      faults = JSON.parse((await readBody(req)).toString() || "[]");
      if (faults.some((f) => !FAULTS.includes(f.action))) return send(res, 400, { msg: "no such fault" });
      return send(res, 200, {});
    }
    const fault = faults.length ? faultFor(`${req.method} ${req.url}`) : null;
    if (fault === "lose-request" || fault === "cut-body") {
      if (fault === "cut-body") {
        const first = await new Promise((r) => req.once("data", r));
        // An upload keeps what arrived of a part, as the real service does.
        const u = req.method === "PATCH" && uploads.get(url.pathname.split("/").pop());
        if (u && Number(req.headers["upload-offset"]) === u.data.length) u.data = Buffer.concat([u.data, first]);
      }
      return req.socket.destroy();
    }
    if (fault === "lose-answer") {
      res.writeHead = () => res;
      res.end = () => (req.socket.destroy(), res);
    }
    if (fault === "corrupt") {
      const end = res.end.bind(res);
      res.end = (body, ...rest) => end(body ? Buffer.from(String(body).replaceAll("module", "mudule")) : body, ...rest);
    }
    const raw = await readBody(req);
    if (url.pathname === "/__test/requests") return send(res, 200, requests.splice(0));
    if (!url.pathname.startsWith("/__test/")) requests = [...requests.slice(-999), { what: `${req.method} ${url.pathname}`, bytes: raw.length }];
    if (fault === "refuse") return send(res, 403, { message: "new row violates row-level security policy" });
    if (fault === "error") return send(res, 503, { message: "Service unavailable" });
    if (fault === "signed-out") return send(res, 401, { code: "PGRST301", message: "JWT expired" });
    try {
      if (url.pathname === "/__test/emails") return send(res, 200, emails);
      if (url.pathname === "/__test/geo" && req.method === "POST") {
        Object.assign(geo, json(raw));
        return send(res, 200, geo);
      }
      if (url.pathname === "/__test/texts") return send(res, 200, texts);
      if (url.pathname === "/__test/expire-sessions" && req.method === "POST") {
        // Ends every session (as "sign out everywhere" or an admin revoke would), so the site must notice.
        sessions.clear();
        refreshTokens.clear();
        reused.clear();
        return send(res, 200, {});
      }
      if (url.pathname === "/__test/age-codes") {
        // As if every emailed code had been sent an hour ago.
        for (const o of otps.values()) o.at -= 60 * 60 * 1000;
        return send(res, 200, {});
      }
      if (url.pathname === "/__test/issued") return send(res, 200, issued);
      if (url.pathname === "/__test/sql" && req.method === "POST") {
        const r = await pool.query(json(raw).sql);
        return send(res, 200, r.rows);
      }
      if (url.pathname.startsWith("/auth/v1/")) return await auth(req, res, url, json(raw));
      if (url.pathname.startsWith("/rest/v1/")) return await rest(req, res, url, json(raw), claimsOf(req));
      if (url.pathname === "/__test/expire-uploads") {
        for (const u of uploads.values()) u.expires = 0;
        return send(res, 200, {});
      }
      if (url.pathname === "/__test/drop-realtime") {
        server.dropRealtime();
        return send(res, 200, {});
      }
      if (url.pathname.startsWith("/storage/v1/upload/resumable")) return await resumable(req, res, url, raw, claimsOf(req));
      if (url.pathname.startsWith("/storage/v1/")) return await storage(req, res, url, raw, claimsOf(req));
      if (url.pathname === "/functions/v1/capture-location") return await captureLocation(req, res, json(raw), claimsOf(req));
      const fname = url.pathname.startsWith("/functions/v1/") ? url.pathname.slice("/functions/v1/".length).split("/")[0] : null;
      if (fname && functions.has(fname)) return await runFunction(functions.get(fname), req, res, raw);
      return send(res, 404, { msg: "not found" });
    } catch (e) {
      console.error("mock-supabase", e);
      return send(res, 500, { msg: String(e.message || e) });
    }
  });
  const realtime = require("./mock-realtime.cjs").attach(server, pool, { claimsOf, asRole });
  server.dropRealtime = () => realtime.sockets.forEach((s) => s.destroy());
  return server;
}

async function startMockSupabase(port, opts) {
  const db = await startDatabase();
  const server = createServer(db.pool, opts);
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    emails,
    debug: () => JSON.stringify({ sessions: sessions.size, log: authLog.slice(-12) }),
    pool: db.pool,
    async stop() {
      server.dropRealtime();
      await new Promise((r) => server.close(r));
      await db.stop();
    },
  };
}

/** Serves /functions/v1/<name> (and its sub-paths) with a real function handler. */
const registerFunction = (name, fn) => functions.set(name, fn);

module.exports = { startMockSupabase, startDatabase, emails, texts, registerFunction };

if (require.main === module) {
  startMockSupabase(Number(process.env.PORT || 54398)).then((m) => console.log(`mock Supabase at ${m.url}`));
}
