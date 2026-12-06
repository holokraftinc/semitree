/**
 * India semiconductor explorer: one flat list of verified entries for the map page, with the segment, the
 * status of a facility project, an official source and the date it was last checked.
 *
 * Nothing is added here by hand. Entries are derived from:
 *  - INDIA_PROJECTS (fabs, ATMP and OSAT facilities with a status and an official source),
 *  - the verified company registry (design centres, equipment, materials, research, startups with a site in India),
 *  - INDIA_UNIVERSITIES (research institutions).
 * Where a segment has no verified entry, the page says so rather than filling it.
 */
import { COMPANIES, companyPoints } from "@/lib/industry/companies";
import type { Company, CompanyType, GeoPoint } from "@/lib/industry/types";
import { INDIA_PROJECTS, INDIA_STATES, INDIA_UNIVERSITIES, PROJECT_STATUS_LABELS, getState, type ProjectStatus } from "./ecosystem";

export type Segment = "fab" | "atmp" | "osat" | "design" | "equipment" | "materials" | "research" | "startup";

export const SEGMENTS: { id: Segment; label: string; plural: string }[] = [
  { id: "fab", label: "Fab", plural: "Fabs" },
  { id: "atmp", label: "ATMP facility", plural: "ATMP facilities" },
  { id: "osat", label: "OSAT", plural: "OSAT" },
  { id: "design", label: "Design centre", plural: "Design centres" },
  { id: "equipment", label: "Equipment company", plural: "Equipment companies" },
  { id: "materials", label: "Material supplier", plural: "Material suppliers" },
  { id: "research", label: "Research institution", plural: "Research institutions" },
  { id: "startup", label: "Semiconductor startup", plural: "Semiconductor startups" },
];

/** A facility's project status, or "listed" for a site that is simply in the verified directory. */
export type EntryStatus = ProjectStatus | "listed";

export const ENTRY_STATUS_LABEL: Record<EntryStatus, string> = { ...PROJECT_STATUS_LABELS, listed: "Established site" };

/** Status filters in the order students meet them. */
export const STATUS_FILTERS: { id: EntryStatus; label: string; hint: string }[] = [
  { id: "operational", label: "Operational", hint: "In commercial production, per the official source" },
  { id: "under-construction", label: "Under construction", hint: "Approved and being built" },
  { id: "announced", label: "Announced", hint: "Publicly announced; no construction reported" },
  { id: "proposed", label: "Proposed", hint: "Under discussion or sought, not yet approved" },
  { id: "listed", label: "Established site", hint: "A company site or institution in the directory (not a facility project)" },
];

export interface ExplorerEntry {
  id: string;
  name: string;
  company: string;
  /** Link to the Semitree company page, when there is one. */
  href?: string;
  segment: Segment;
  city: string;
  state: string;
  stateSlug?: string;
  status: EntryStatus;
  summary?: string;
  source: { label: string; url: string } | null;
  lastVerified: string | null;
}

const MATERIALS: CompanyType[] = ["materials", "chemicals", "silicon-wafers"];

function companySource(c: Company): { label: string; url: string } | null {
  const s = c.sources?.find((x) => /^https:\/\//.test(x.url));
  if (s) return { label: `${s.label} (company site)`, url: s.url };
  return c.website ? { label: "Company website", url: c.website } : null;
}

function segmentOf(c: Company, p: GeoPoint): Segment | null {
  if (p.kind === "fab") return "fab";
  if (p.kind === "atmp") return "atmp";
  if (p.kind === "osat") return "osat";
  if (c.types.includes("startup")) return "startup";
  if (c.types.includes("equipment")) return "equipment";
  if (c.types.some((t) => MATERIALS.includes(t))) return "materials";
  if (c.types.includes("research")) return "research";
  if (p.kind === "rd") return "design";
  return null;
}

export function explorerEntries(): ExplorerEntry[] {
  const out: ExplorerEntry[] = [];
  const projectKey = new Set<string>();

  for (const p of INDIA_PROJECTS) {
    const c = COMPANIES.find((x) => x.slug === p.companySlug);
    projectKey.add(`${p.companySlug}|${p.city}`);
    out.push({
      id: `project:${p.slug}`,
      name: p.name,
      company: c?.name ?? p.companySlug,
      href: c ? `/industry/companies/${c.slug}` : undefined,
      segment: p.kind === "rd" ? "design" : p.kind,
      city: p.city,
      state: getState(p.stateSlug)?.name ?? p.stateSlug,
      stateSlug: p.stateSlug,
      status: p.status,
      summary: p.summary,
      source: p.source ?? (c ? companySource(c) : null),
      lastVerified: p.lastVerified,
    });
  }

  for (const c of COMPANIES) {
    for (const p of companyPoints(c)) {
      if (p.countryCode !== "IN" || p.kind === "hq" && c.types.every((t) => !["startup", "equipment", "materials", "chemicals", "silicon-wafers", "research"].includes(t))) continue;
      if (projectKey.has(`${c.slug}|${p.city}`)) continue;
      const segment = segmentOf(c, p);
      if (!segment) continue;
      out.push({
        id: `site:${c.slug}:${p.city}:${p.label}`,
        name: p.label,
        company: c.name,
        href: `/industry/companies/${c.slug}`,
        segment,
        city: p.city,
        state: p.state ?? "",
        stateSlug: INDIA_STATES.find((s) => s.name === p.state)?.slug,
        status: "listed",
        source: companySource(c),
        lastVerified: c.lastVerified ?? null,
      });
    }
  }

  for (const u of INDIA_UNIVERSITIES) {
    out.push({
      id: `institution:${u.slug}`,
      name: u.name,
      company: u.name,
      segment: "research",
      city: u.city,
      state: getState(u.stateSlug)?.name ?? u.stateSlug,
      stateSlug: u.stateSlug,
      status: "listed",
      summary: u.focus,
      source: UNIVERSITY_SOURCES[u.slug] ?? null,
      lastVerified: null,
    });
  }
  return out.sort((a, b) => a.segment.localeCompare(b.segment) || a.state.localeCompare(b.state) || a.name.localeCompare(b.name));
}

/** Official sites of the listed institutions (the home page of each institution). */
export const UNIVERSITY_SOURCES: Record<string, { label: string; url: string }> = {
  "iisc-bengaluru": { label: "IISc (official site)", url: "https://iisc.ac.in/" },
  "iit-bombay": { label: "IIT Bombay (official site)", url: "https://www.iitb.ac.in/" },
  "iit-madras": { label: "IIT Madras (official site)", url: "https://www.iitm.ac.in/" },
  "iit-hyderabad": { label: "IIT Hyderabad (official site)", url: "https://iith.ac.in/" },
};

export interface ExplorerFilter {
  segment?: Segment | "";
  status?: EntryStatus | "";
  state?: string;
  query?: string;
}

export function filterEntries(entries: ExplorerEntry[], f: ExplorerFilter): ExplorerEntry[] {
  const q = (f.query ?? "").trim().toLowerCase();
  return entries.filter(
    (e) =>
      (!f.segment || e.segment === f.segment) &&
      (!f.status || e.status === f.status) &&
      (!f.state || e.state === f.state) &&
      (!q || `${e.name} ${e.company} ${e.city} ${e.state}`.toLowerCase().includes(q)),
  );
}

export function countBy<T extends string>(entries: ExplorerEntry[], key: (e: ExplorerEntry) => T): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) out[key(e)] = (out[key(e)] ?? 0) + 1;
  return out;
}

/** Segments of the value chain a learning topic belongs to (used to connect lessons to Indian entries). */
export function entriesInSegments(entries: ExplorerEntry[], segments: Segment[]): ExplorerEntry[] {
  const set = new Set(segments);
  return entries.filter((e) => set.has(e.segment));
}
