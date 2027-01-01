/**
 * Saved Chip Lab designs ↔ the chip_lab_designs table (migration 14).
 * Owner-only by Row Level Security: these calls work only for a signed-in user, and only on that user's rows.
 * user_id is never sent; the database takes it from the session.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";

type Client = SupabaseClient<Database>;
export type DesignRow = Tables<"chip_lab_designs">;
export type Hdl = "verilog" | "systemverilog" | "vhdl";

export const HDL_LABEL: Record<string, string> = {
  verilog: "Verilog",
  systemverilog: "SystemVerilog",
  vhdl: "VHDL",
  "semitree-circuit": "Logic circuit",
};

export const MAX_SOURCE_CHARS = 200_000;

const FILE_EXT: Record<Hdl, string> = { verilog: "v", systemverilog: "sv", vhdl: "vhd" };

export function newClientId(): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  return `d-${r.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`;
}

/** A module name from a design name: letters, digits and underscores, starting with a letter. */
export function moduleName(name: string): string {
  const m = name.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  const s = /^[a-z]/.test(m) ? m : `design_${m}`;
  return s.slice(0, 64).replace(/_+$/, "") || "design";
}

export function nameError(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give the design a name.";
  if (n.length > 120) return "Use at most 120 characters.";
  return null;
}

/** The starting file for a new design: an empty module, so nothing claims to be a working circuit. */
export function starterFiles(name: string, hdl: Hdl): { files: Record<string, string>; top: string } {
  const top = moduleName(name);
  const file = `${top}.${FILE_EXT[hdl]}`;
  const body =
    hdl === "vhdl"
      ? `library ieee;\nuse ieee.std_logic_1164.all;\n\nentity ${top} is\nend entity ${top};\n\narchitecture rtl of ${top} is\nbegin\nend architecture rtl;\n`
      : `module ${top} (\n);\n\nendmodule\n`;
  return { files: { [file]: body }, top };
}

/** The first source file of a design, for the plain editor. */
export function mainFile(row: Pick<DesignRow, "files">): { path: string; text: string } | null {
  const f = row.files as Record<string, unknown> | null;
  if (!f || typeof f !== "object") return null;
  const path = Object.keys(f).sort()[0];
  return path && typeof f[path] === "string" ? { path, text: f[path] as string } : null;
}

export async function listDesigns(db: Client) {
  return db.from("chip_lab_designs").select("id, client_id, name, kind, language, origin, top_module, revision, updated_at").neq("origin", "assignment").order("updated_at", { ascending: false }).limit(200);
}

export async function getDesign(db: Client, id: string) {
  return db.from("chip_lab_designs").select("*").eq("id", id).maybeSingle();
}

export async function createDesign(db: Client, name: string, hdl: Hdl) {
  const { files, top } = starterFiles(name, hdl);
  return db
    .from("chip_lab_designs")
    .insert({ client_id: newClientId(), name: name.trim(), kind: "hdl", language: hdl, files: files as Json, top_module: top, client_updated_at: new Date().toISOString() })
    .select("id")
    .single();
}

/** Saves an edit. The database ignores it if the stored copy is newer (client_updated_at). */
export async function saveDesign(db: Client, id: string, patch: { name?: string; files?: Record<string, string> }) {
  const row: Database["public"]["Tables"]["chip_lab_designs"]["Update"] = { client_updated_at: new Date().toISOString() };
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.files !== undefined) row.files = patch.files as Json;
  return db.from("chip_lab_designs").update(row).eq("id", id).select("revision, updated_at").maybeSingle();
}

export async function deleteDesign(db: Client, id: string) {
  return db.from("chip_lab_designs").delete().eq("id", id);
}

/** Opens Chip Lab for the signed-in user: creates their Chip Lab profile on the first visit. */
export async function ensureChipLabProfile(db: Client) {
  return db.rpc("ensure_chip_lab_profile");
}
