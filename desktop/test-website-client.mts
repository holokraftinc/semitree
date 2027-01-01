/**
 * The website's own project code (src/features/chip-lab/platform/cloud-store.ts), so that the Mac app's tests have the
 * real other device to synchronize with. Started by desktop/test-accounts.mjs:  test-website-client.mts <Supabase address>
 * Prints its own address. POST { do, token, ... } as a signed-in person.
 */
import http from "node:http";
import { createClient } from "@supabase/supabase-js";
import type { AddressInfo } from "node:net";
import type { Database } from "../src/lib/supabase/database.types";
import { cloudStore } from "../src/features/chip-lab/platform/cloud-store";
import type { ProjectStore } from "../src/features/chip-lab/platform/project-store";

type Files = Record<string, string>;
interface Ask {
  do: "create" | "open" | "save" | "name" | "trash" | "restore" | "run";
  token: string;
  id?: string;
  name?: string;
  files?: Files;
  /** The revision the page has. */
  revision?: number;
  renamed?: [string, string][];
  mine?: boolean;
  trash?: boolean;
  version?: number;
}

const stores = new Map<string, ProjectStore>();
function storeOf(token: string): ProjectStore {
  const user = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub as string;
  const known = stores.get(token) ?? cloudStore(createClient<Database>(process.argv[2], "test-anon-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } }), user);
  stores.set(token, known);
  return known;
}

async function answer(a: Ask): Promise<unknown> {
  const store = storeOf(a.token);
  switch (a.do) {
    case "create":
      return (await store.createDesign({ name: a.name!, language: "systemverilog", files: a.files })).data;
    case "open":
      return (await store.getDesign(a.id!)).data;
    case "name":
      return store.renameDesign(a.id!, a.name!);
    case "trash":
      return store.trashDesign(a.id!, a.trash!);
    case "restore": {
      const list = (await store.listVersions(a.id!)).data!;
      return store.restoreVersion(list.find((v) => v.version_number === a.version)!.id, a.revision!);
    }
    case "run":
      return store.recordRun(a.id!, { kind: "simulate", engine: "x", engine_version: "1", status: "success", verdict: "PASS", design_revision: a.revision!, errors: 0, warnings: 0, duration_ms: 1 } as never, "log", undefined, { project: a.files! });
    case "save": {
      // What the design page does (ChipLabDesign.tsx).
      for (const [from, to] of a.renamed ?? []) store.noteRename!(a.id!, from, to);
      const first = a.mine ? null : await store.saveDesign(a.id!, a.revision!, "save", { files: a.files });
      if (first && first.status !== "conflict") return first;
      const c = (await store.compare!(a.id!, a.revision!))!;
      const { files, conflicts } = c.merge(a.files!, a.mine ? "mine" : undefined);
      if (conflicts.length && !a.mine) return { status: "conflict", conflicts };
      return store.saveDesign(a.id!, c.latest.revision, "save", { files, ...(a.mine ? { keepReplaced: true } : {}) });
    }
  }
}

const server = http.createServer(async (req, res) => {
  const parts: Buffer[] = [];
  for await (const p of req) parts.push(p as Buffer);
  try {
    res.end(JSON.stringify((await answer(JSON.parse(Buffer.concat(parts).toString()) as Ask)) ?? null));
  } catch (e) {
    res.writeHead(500).end(JSON.stringify({ error: String((e as Error).stack) }));
  }
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
