/**
 * What happens when many devices save one project at the very same moment, on a throwaway PostgreSQL with the real
 * migrations: every request on a connection of its own, let go together. Needs PostgreSQL's programs (PG_BIN).
 *
 *   node scripts/db/test-sync-concurrency.mjs
 */
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { startDatabase } = require("../e2e/mock-supabase.cjs");
const { Pool } = require("pg");

const AT_ONCE = 24;
const sha = (text) => createHash("sha256").update(text).digest("hex");
const db = await startDatabase();
const pool = new Pool({ ...db.pool.options, max: AT_ONCE });
let failed = 0;

function check(ok, what, note = "") {
  console.log(`  ${ok ? "✓" : "✗"} ${what}${note ? ` (${note})` : ""}`);
  if (!ok) failed++;
}
const row = async (sql, args = []) => (await db.pool.query(sql, args)).rows[0];
const together = (n, work) => Promise.all(Array.from({ length: n }, (_, i) => work(i)));
/** "1 committed, 23 conflict" */
function tally(answers) {
  const n = {};
  for (const a of answers) {
    const kind = a.code ?? a.status;
    n[kind] = (n[kind] ?? 0) + 1;
  }
  return Object.entries(n).map(([kind, times]) => `${times} ${kind}`).join(", ");
}

/** A signed-in person with a device per connection. Each request is made as the website's service makes it. */
async function person(email) {
  const user = randomUUID();
  await db.pool.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{}')", [user, email]);
  const rpc = async (name, args) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
      await c.query("set local role authenticated");
      const list = Object.keys(args).map((k, i) => `${k} => $${i + 1}`).join(", ");
      const values = Object.values(args).map((v) => (v && typeof v === "object" ? JSON.stringify(v) : v));
      const { rows } = await c.query(`select public.${name}(${list}) as out`, values);
      await c.query("commit");
      return rows[0].out;
    } catch (e) {
      await c.query("rollback");
      return { status: "refused", code: `${e.code} ${e.message}` };
    } finally {
      c.release();
    }
  };
  const devices = await together(AT_ONCE, async (i) => {
    const id = randomUUID();
    await rpc("chip_lab_sync_register_device", { p_device: id, p_platform: i % 2 ? "macos" : "web", p_name: `Device ${i}` });
    return id;
  });
  const file = (path, content) => ({ file_id: randomUUID(), revision_id: randomUUID(), path, sha256: sha(content), content });
  return {
    user,
    rpc,
    file,
    create: (files, { operation = randomUUID(), project = randomUUID(), device = 0 } = {}) =>
      rpc("chip_lab_sync_create", { p_operation: operation, p_device: devices[device], p_id: project, p_project: { name: "Shared", language: "verilog" }, p_files: files }),
    commit: (project, base, changes, { operation = randomUUID(), device = 0, settings = {} } = {}) =>
      rpc("chip_lab_sync_commit", { p_operation: operation, p_device: devices[device], p_project: project, p_base_revision: base, p_changes: changes, p_settings: settings }),
    manifest: (project) => rpc("chip_lab_sync_manifest", { p_project: project }),
  };
}
const put = (f, content) => ({ op: "put", file_id: f.file_id, revision_id: randomUUID(), base_revision_id: f.revision_id, path: f.path, sha256: sha(content), content });
const revisions = async (project) => (await row("select count(*)::int as n from public.chip_lab_file_revisions where project_id = $1", [project])).n;

/** The project's row, its newest manifest and its file records say the same, and every revision follows the one before. */
async function consistent(project, what) {
  const d = await row("select revision, files from public.chip_lab_designs where id = $1", [project]);
  const m = await row("select count(*)::int as n, max(revision) as last from public.chip_lab_manifests where project_id = $1", [project]);
  const files = (await db.pool.query("select f.path, r.sha256 from public.chip_lab_files f join public.chip_lab_file_revisions r on r.id = f.head_revision_id where f.project_id = $1 and f.deleted_at is null", [project])).rows;
  const same = files.length === Object.keys(d.files).length && files.every((f) => sha(d.files[f.path] ?? "") === f.sha256);
  // A chain has no branches: no two revisions of a file were made from the same one.
  const forks = (await row("select count(*)::int as n from (select parent_id from public.chip_lab_file_revisions where project_id = $1 and parent_id is not null group by parent_id having count(*) > 1) x", [project])).n;
  check(same && forks === 0 && m.last === d.revision && m.n === d.revision, `${what}: text, manifest and history agree, and no revision has two successors`, `revision ${d.revision}, ${m.n} manifests`);
}

try {
  console.log(`${AT_ONCE} connections at the same moment, PostgreSQL ${(await row("show server_version")).server_version}`);

  console.log("\nThe same file, everyone from the same revision");
  {
    const p = await person("same-file@example.test");
    const top = p.file("top.v", "module top; endmodule\n");
    const made = await p.create([top]);
    let base = top;
    let wrong = 0;
    let last = "";
    for (let round = 0; round < 10; round++) {
      const answers = await together(AT_ONCE, (i) => p.commit(made.project_id, made.revision + round, [put(base, `module top; endmodule\n// round ${round}, device ${i}\n`)], { device: i }));
      last = tally(answers);
      const won = answers.filter((a) => a.status === "committed");
      const told = answers.filter((a) => a.status === "conflict" && a.revision === made.revision + round + 1);
      if (won.length !== 1 || told.length !== AT_ONCE - 1) wrong++;
      const m = await p.manifest(made.project_id);
      base = { ...top, revision_id: m.files[0].revision_id };
    }
    check(wrong === 0, "in each of 10 rounds exactly one is saved, and all others are told the revision that won", `each round: ${last}`);
    check((await revisions(made.project_id)) === 11, "a save that was refused left no revision behind", `${await revisions(made.project_id)} revisions`);
    await consistent(made.project_id, "afterwards");
  }

  console.log("\nEveryone changes a file of their own, and tries again after a conflict");
  {
    const p = await person("own-file@example.test");
    const files = Array.from({ length: AT_ONCE }, (_, i) => p.file(`m${i}.v`, `module m${i}; endmodule\n`));
    const made = await p.create(files);
    let tries = 0;
    const answers = await together(AT_ONCE, async (i) => {
      for (let base = made.revision; ; ) {
        tries++;
        const a = await p.commit(made.project_id, base, [put(files[i], `module m${i}; endmodule\n// device ${i}\n`)], { device: i });
        if (a.status !== "conflict") return a;
        base = a.revision;
      }
    });
    const { files: now } = await row("select files from public.chip_lab_designs where id = $1", [made.project_id]);
    check(answers.every((a) => a.status === "committed") && files.every((f, i) => now[f.path].includes(`// device ${i}\n`)), "every device's change is there at the end", `${tries} requests for ${AT_ONCE} changes`);
    await consistent(made.project_id, "afterwards");
  }

  console.log("\nOne request that arrives many times at once");
  {
    const p = await person("repeated@example.test");
    const [operation, project] = [randomUUID(), randomUUID()];
    const top = p.file("top.v", "module top; endmodule\n");
    const made = await together(AT_ONCE, () => p.create([top], { operation, project }));
    const projects = (await row("select count(*)::int as n from public.chip_lab_designs where user_id = $1", [p.user])).n;
    check(projects === 1 && made.every((a) => a.status === "committed" && a.project_id === project), "a project is made once, and everyone gets the answer", tally(made));
    const change = [put(top, "module top; wire a; endmodule\n")];
    const again = randomUUID();
    const saved = await together(AT_ONCE, () => p.commit(project, 1, change, { operation: again }));
    check(saved.every((a) => a.status === "committed" && a.revision === 2) && saved.filter((a) => !a.replayed).length === 1 && (await revisions(project)) === 2, "a change is saved once, and everyone gets the answer", `${tally(saved)}, ${await revisions(project)} revisions`);
    // Two devices that made the same project id at the same time, with different requests.
    const other = randomUUID();
    const both = await together(AT_ONCE, (i) => p.create([p.file("a.v", `// ${i}\n`)], { project: other, device: i }));
    check(both.filter((a) => a.status === "committed").length === 1 && both.filter((a) => a.code === "project_exists").length === AT_ONCE - 1, "different requests for one project id make one project", tally(both));
    await consistent(project, "afterwards");
  }

  console.log("\nOne device deletes the file, others change it");
  {
    const p = await person("deleted@example.test");
    let wrong = 0;
    const winners = {};
    for (let round = 0; round < 10; round++) {
      const top = p.file("top.v", "module top; endmodule\n");
      const { project_id: id } = await p.create([top, p.file("b.v", "module b; endmodule\n")]);
      const answers = await together(AT_ONCE, (i) => p.commit(id, 1, (i + round) % 2 ? [{ op: "delete", file_id: top.file_id, revision_id: randomUUID(), base_revision_id: top.revision_id }] : [put(top, `// ${i}\n`)], { device: i }));
      const won = answers.findIndex((a) => a.status === "committed");
      const kind = (won + round) % 2 ? "deletion" : "change";
      winners[kind] = (winners[kind] ?? 0) + 1;
      const f = await row("select deleted_at from public.chip_lab_files where id = $1", [top.file_id]);
      if (answers.filter((a) => a.status === "committed").length !== 1 || !!f.deleted_at !== (kind === "deletion")) wrong++;
    }
    check(wrong === 0, "in each of 10 rounds one wins, and the others hear of it", Object.entries(winners).map(([k, v]) => `${v}x the ${k}`).join(", "));
  }

  console.log("\nAn older copy of the website saves at the same time");
  {
    const p = await person("older@example.test");
    const top = p.file("top.v", "module top; endmodule\n");
    const { project_id: id } = await p.create([top]);
    const answers = await together(AT_ONCE, (i) =>
      i % 2 ? p.rpc("chip_lab_save_design", { p_design_id: id, p_expected_revision: 1, p_mode: "save", p_files: { "top.v": `// older ${i}\n` } }) : p.commit(id, 1, [put(top, `// newer ${i}\n`)], { device: i }),
    );
    check(answers.filter((a) => a.status === "committed" || a.status === "saved").length === 1, "one is saved, whichever way it came", tally(answers));
    await consistent(id, "afterwards");
  }
} finally {
  await pool.end();
  await db.stop();
}
console.log(failed ? `\n${failed} failed` : "\nAll as it should be");
process.exit(failed ? 1 : 0);
