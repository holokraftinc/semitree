/**
 * Connects a learning topic to the Indian semiconductor industry (Phase 11).
 *
 * Everything here is derived from registries that already carry sources and dates:
 *  - the supply-chain stage and its equipment categories (src/lib/knowledge),
 *  - global companies from the verified company registry,
 *  - Indian facilities and sites from the India explorer (src/lib/india/explorer),
 *  - career roles (src/lib/careers/roles).
 * Where no verified Indian entry exists for a segment, `indian` is empty and the panel says so.
 */
import { COMPANIES } from "@/lib/industry/companies";
import { homeCategory } from "@/lib/learn/curriculum";
import { CAREER_ROLES, type CareerRole } from "@/lib/careers/roles";
import { getStage, stageEquipment } from "@/lib/knowledge/supply-chain";
import { getProcess } from "@/lib/knowledge/manufacturing";
import { supplyStageForLesson, type ConnLink } from "@/lib/knowledge/lesson-connections";
import { entriesInSegments, explorerEntries, SEGMENTS, type ExplorerEntry, type Segment } from "./explorer";

interface Profile {
  /** Heading context, such as "Packaging". */
  topic: string;
  /** Supply-chain stage slugs shown as "where this sits". */
  stages: string[];
  /** Equipment categories come from this manufacturing process, else from the stage. */
  process?: string;
  /** Company types (registry) shown as global players, matched with the process when there is one. */
  companyTypes: string[];
  segments: Segment[];
  roles: string[];
  /** A sentence on the Indian context, written without claims beyond the registries. */
  note: string;
}

const BY_CATEGORY: Record<string, Profile> = {
  materials: { topic: "Materials", stages: ["raw-materials", "wafer-manufacturing"], companyTypes: ["materials", "chemicals", "silicon-wafers"], segments: ["materials", "research"], roles: ["process-engineer", "supply-chain-professional"], note: "The explorer lists only the material suppliers with a verified site in India." },
  transistors: { topic: "Transistors", stages: ["fab"], companyTypes: ["foundry", "idm"], segments: ["fab", "research"], roles: ["device-engineer", "process-engineer"], note: "The explorer lists the research institutions in the directory." },
  "vlsi-design": { topic: "VLSI design", stages: ["chip-design", "eda"], companyTypes: ["eda", "fabless"], segments: ["design", "startup"], roles: ["design-engineer", "verification-engineer", "physical-design-engineer", "dft-engineer"], note: "The explorer lists the design centres in the verified directory." },
  manufacturing: { topic: "Manufacturing", stages: ["fab", "wafer-processing"], companyTypes: ["foundry", "idm", "equipment"], segments: ["fab", "equipment", "materials"], roles: ["process-engineer", "equipment-engineer", "device-engineer"], note: "The explorer shows each Indian fab project with its official status." },
  packaging: { topic: "Packaging", stages: ["packaging"], companyTypes: ["osat", "atmp", "packaging"], segments: ["atmp", "osat"], roles: ["packaging-engineer", "test-engineer"], note: "The explorer lists ATMP and OSAT facilities with their official status, so you can see which are operating and which are still being built." },
  testing: { topic: "Testing", stages: ["testing"], companyTypes: ["testing", "osat", "atmp"], segments: ["osat", "atmp"], roles: ["test-engineer", "dft-engineer"], note: "Final test usually happens at ATMP and OSAT facilities." },
  "supply-chain": { topic: "Supply chain", stages: ["raw-materials", "fab", "packaging"], companyTypes: ["equipment", "materials", "foundry", "osat"], segments: ["fab", "atmp", "osat", "equipment", "materials"], roles: ["supply-chain-professional"], note: "Supply chain jobs connect all of these segments." },
  "chip-architecture": { topic: "Chip architecture", stages: ["chip-design"], companyTypes: ["fabless", "design-services"], segments: ["design", "startup"], roles: ["design-engineer", "physical-design-engineer"], note: "The explorer lists design centres and startups with a verified site in India." },
  "ai-chips": { topic: "AI chips", stages: ["chip-design"], companyTypes: ["fabless", "startup"], segments: ["design", "startup"], roles: ["design-engineer", "verification-engineer"], note: "The explorer lists design centres and startups with a verified site in India." },
};

/** Topic-specific overrides where a lesson names a precise part of the industry. */
const BY_LESSON: Record<string, Partial<Profile>> = {
  lithography: { topic: "Photolithography", stages: ["fab", "semiconductor-equipment"], process: "lithography", companyTypes: ["equipment"], segments: ["equipment", "fab", "research"], roles: ["process-engineer", "equipment-engineer"], note: "Only Indian equipment and research entries that are verified are listed." },
  photoresist: { topic: "Photoresist and lithography", stages: ["fab", "semiconductor-equipment"], process: "lithography", companyTypes: ["equipment", "chemicals"], segments: ["materials", "equipment", "fab"], roles: ["process-engineer", "equipment-engineer"], note: "Photoresists are specialty chemicals; only suppliers with a verified site in India are listed." },
  packaging: { topic: "Packaging technologies", process: "packaging", stages: ["packaging"], companyTypes: ["osat", "atmp", "packaging"], segments: ["atmp", "osat"], roles: ["packaging-engineer", "test-engineer"], note: "The explorer lists ATMP and OSAT facilities with their official status, so you can see which are operating and which are still being built." },
  "what-is-packaging": { topic: "Packaging technologies", process: "packaging", stages: ["packaging"], companyTypes: ["osat", "atmp", "packaging"], segments: ["atmp", "osat"], roles: ["packaging-engineer", "test-engineer"], note: "The explorer lists ATMP and OSAT facilities with their official status, so you can see which are operating and which are still being built." },
  rtl: { topic: "RTL design flow", stages: ["chip-design", "eda"], companyTypes: ["eda"], roles: ["design-engineer", "verification-engineer"] },
  synthesis: { topic: "Design flow and EDA", stages: ["eda", "chip-design"], companyTypes: ["eda"], roles: ["design-engineer", "physical-design-engineer", "dft-engineer"] },
  verification: { topic: "Design flow and EDA", stages: ["eda"], companyTypes: ["eda"], roles: ["verification-engineer", "design-engineer"] },
  "physical-design": { topic: "Design flow and EDA", stages: ["eda"], companyTypes: ["eda"], roles: ["physical-design-engineer", "dft-engineer"] },
};

export interface IndustryConnection {
  topic: string;
  note: string;
  stages: ConnLink[];
  equipment: string[];
  /** Global players for this part of the industry, from the verified registry. */
  companies: ConnLink[];
  segments: { id: Segment; plural: string; count: number }[];
  /** Indian entries (facilities, sites, institutions), capped for the panel. */
  indian: ExplorerEntry[];
  roles: { id: string; title: string }[];
  /** True when none of the segments has a verified Indian entry. */
  indiaEmpty: boolean;
}

const MAX_INDIAN = 6;
const MAX_GLOBAL = 6;

/** The industry connection for a lesson ref ("semi:lithography", "learn:finfet"), or null when the topic has none. */
export function industryConnection(ref: string, entries: ExplorerEntry[] = explorerEntries()): IndustryConnection | null {
  const [, slug] = ref.split(":");
  const cat = homeCategory(ref);
  const base = cat ? BY_CATEGORY[cat.id] : undefined;
  const over = BY_LESSON[slug];
  if (!base && !over) return null;
  const p: Profile = { ...(base ?? (over as Profile)), ...(over ?? {}) } as Profile;

  const stageSlugs = [...new Set([supplyStageForLesson(slug)?.href.split("/").pop(), ...p.stages].filter((s): s is string => !!s && !!getStage(s)))];
  const stages = stageSlugs.map((s) => ({ label: getStage(s)!.name, href: `/supply-chain/${s}` }));

  const processEquip = p.process ? getProcess(p.process)?.equipment : undefined;
  const equipment = processEquip ?? [...new Set(stageSlugs.flatMap((s) => stageEquipment(getStage(s)!)))].slice(0, 8);

  const types = new Set(p.companyTypes);
  let pool = COMPANIES.filter((c) => c.types.some((t) => types.has(t)));
  if (p.process) {
    const narrowed = pool.filter((c) => (c.relatedProcesses ?? []).includes(p.process!));
    if (narrowed.length) pool = narrowed;
  }
  const companies = pool.slice(0, MAX_GLOBAL).map((c) => ({ label: c.name, href: `/industry/companies/${c.slug}` }));

  const inSegments = entriesInSegments(entries, p.segments);
  const segments = p.segments.map((id) => ({ id, plural: SEGMENTS.find((s) => s.id === id)!.plural, count: entries.filter((e) => e.segment === id).length }));
  // Facility projects first, then established sites.
  const rank = (e: ExplorerEntry) => (e.status === "listed" ? 1 : 0);
  const indian = [...inSegments].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_INDIAN);

  const roles = p.roles.map((id) => CAREER_ROLES.find((r: CareerRole) => r.id === id)).filter((r): r is CareerRole => !!r).map((r) => ({ id: r.id, title: r.title }));

  return { topic: p.topic, note: p.note, stages, equipment, companies, segments, indian, roles, indiaEmpty: inSegments.length === 0 };
}
