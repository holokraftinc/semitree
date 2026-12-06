import { visibleLink } from "@/lib/features";

/**
 * Semitree information architecture — the single source of truth for the new
 * "India's Semiconductor Ecosystem" section hierarchy.
 *
 * This module declares the sections, their sub-items, and whether each item is
 * `available` (a real route today) or `coming-soon` (scaffolded for a later
 * phase). The navigation and the section-hub pages both read from here, so the
 * hierarchy is edited in ONE place.
 *
 * No content or data is implemented here — this is structure only. Existing
 * routes are referenced, never moved; `coming-soon` items intentionally have no
 * live destination and are rendered as non-links.
 */

export type IaStatus = "available" | "coming-soon";

export interface IaItem {
  label: string;
  /** Destination for `available` items. Omit/ignore for `coming-soon`. */
  href?: string;
  description?: string;
  status: IaStatus;
}

/** A titled group of items, used for grouped (mega-menu) sections. */
export interface MegaGroup {
  title: string;
  items: IaItem[];
}

export interface IaSection {
  /** Stable key. */
  key: string;
  /** Section landing route. */
  href: string;
  label: string;
  /** One-line purpose shown under the section title. */
  tagline: string;
  /** Whether the section landing page exists today or is scaffolded this phase. */
  landing: "existing" | "scaffold";
  items: IaItem[];
  /**
   * Optional grouped structure for the desktop mega menu and (when present) the
   * section hub. Sections without a menu render as a plain nav link.
   */
  menu?: MegaGroup[];
}

const A = (label: string, href: string, description?: string): IaItem => ({ label, href, description, status: "available" });
const SOON = (label: string, description?: string): IaItem => ({ label, description, status: "coming-soon" });

/* ------------------------------------------------------------------ *
 * Previous primary sections (Explore, Industry, Companies, India, Supply
 * chain, Insights, Opportunities, Projects), used in the header until the
 * Phase 1 revamp (2026-12-05). Kept, not deleted: their landing pages
 * (/explore, /companies) still read their section from here through
 * getIaSection, and every link in them is still reachable from the new nav.
 * ------------------------------------------------------------------ */

const LEGACY_IA_SECTIONS: IaSection[] = [
  {
    key: "explore",
    href: "/explore",
    label: "Explore",
    tagline: "Understand the technology.",
    landing: "existing",
    items: [
      A("Semiconductor 101", "/semiconductors/learn", "Start from first principles."),
      A("How chips are made", "/semiconductors/learn/journey", "The wafer-to-chip manufacturing journey."),
      A("Design", "/semiconductors/design", "How an idea becomes a manufacturable chip."),
      A("Manufacturing", "/manufacturing", "Front-end wafer processing, step by step."),
      A("Packaging", "/semiconductors/packaging", "Turning dies into usable components."),
      A("Testing", "/semiconductors/testing", "Wafer sort, package test, reliability, and yield."),
      A("Equipment", "/semiconductors/equipment", "The tools that build chips."),
      A("Materials", "/semiconductors/materials", "The materials chips are built from."),
      A("Supply chain", "/supply-chain", "How the ecosystem connects, end to end."),
      A("Glossary", "/concepts", "Key concepts and terminology."),
      A("Tools", "/semiconductors/tools", "Interactive calculators and explorers."),
    ],
    menu: [
      {
        title: "Learn",
        items: [
          A("Semiconductor 101", "/semiconductors/learn"),
          A("How chips are made", "/semiconductors/learn/journey"),
          A("Design", "/semiconductors/design"),
          A("Manufacturing", "/manufacturing"),
          A("Packaging", "/semiconductors/packaging"),
          A("Testing", "/semiconductors/testing"),
          A("Equipment", "/semiconductors/equipment"),
          A("Materials", "/semiconductors/materials"),
          A("Glossary", "/concepts"),
        ],
      },
      {
        title: "Tools",
        items: [
          A("Semiconductor tools", "/semiconductors/tools"),
          A("Manufacturing tools", "/semiconductors/tools?category=manufacturing"),
          A("Packaging tools", "/semiconductors/tools?category=packaging"),
          A("Device physics", "/semiconductors/tools?category=device-physics"),
        ],
      },
    ],
  },
  {
    key: "industry",
    href: "/industry",
    label: "Industry",
    tagline: "Understand the industry structure.",
    landing: "existing",
    items: [
      A("Value chain", "/supply-chain", "Design through end markets."),
      A("Company directory", "/industry/companies", "Companies across the ecosystem."),
      A("Ecosystem graph", "/ecosystem", "How every entity connects."),
      A("Global map", "/industry/map", "The industry plotted by location."),
      SOON("Fabs", "Wafer fabrication facilities."),
      SOON("OSAT / ATMP", "Assembly, test, and packaging."),
      SOON("Design & IP", "Fabless design houses and IP."),
      SOON("Equipment", "Equipment makers."),
      SOON("Materials", "Materials and consumables suppliers."),
      SOON("Packaging", "Advanced packaging players."),
      SOON("Testing", "Test houses and services."),
      A("Suppliers", "/suppliers", "The broader supplier base."),
      SOON("Startups", "Emerging companies."),
      SOON("Electronics", "Downstream electronics."),
    ],
    menu: [
      {
        title: "Value chain",
        items: [
          A("Design", "/supply-chain/chip-design"),
          A("EDA / IP", "/supply-chain/eda"),
          A("Equipment", "/supply-chain/semiconductor-equipment"),
          A("Materials", "/supply-chain/raw-materials"),
          A("Fab", "/supply-chain/fab"),
          A("Packaging", "/supply-chain/packaging"),
          A("Testing", "/supply-chain/testing"),
          A("Electronics", "/supply-chain/electronics"),
        ],
      },
      {
        title: "Industry",
        items: [
          A("Company directory", "/industry/companies"),
          A("Ecosystem graph", "/ecosystem"),
          A("Global map", "/industry/map"),
          A("Suppliers", "/suppliers"),
          SOON("Fabs"),
          SOON("OSAT / ATMP"),
          SOON("Startups"),
        ],
      },
    ],
  },
  {
    key: "companies",
    href: "/companies",
    label: "Companies",
    tagline: "Discover the companies.",
    landing: "scaffold",
    items: [
      A("Company directory", "/industry/companies", "Browse all companies."),
      A("Supplier directory", "/suppliers", "Equipment, chemicals, wafers, materials, and the support base."),
      A("Global map", "/industry/map", "Companies by location."),
      SOON("Fabs", "Foundries and IDMs."),
      SOON("OSAT / ATMP", "Assembly and test."),
      SOON("Design companies", "Fabless and IP."),
      SOON("Equipment companies", "Tooling vendors."),
      SOON("Materials companies", "Materials suppliers."),
      SOON("Startups", "Emerging companies."),
      SOON("Research organizations", "Labs and institutes."),
    ],
  },
  {
    key: "india",
    href: "/india",
    label: "India",
    tagline: "Understand India's ecosystem.",
    landing: "existing",
    items: [
      A("India overview", "/india", "The ecosystem at a glance."),
      A("India semiconductor map", "/industry/map/india", "Projects and companies across India."),
      A("States", "/india#states-h", "Ecosystem by state."),
      A("Projects", "/india#projects-h", "Announced fabs, ATMP, and facilities."),
      A("Investments", "/india#investments-h", "Announced funding and incentives."),
      A("Indian companies", "/industry/companies", "Companies operating in India."),
      A("Suppliers", "/suppliers", "The supplier base."),
      A("Talent", "/india#talent-h", "Research institutions and skills."),
      SOON("Government & policy", "Schemes and policy tracker."),
    ],
    menu: [
      {
        title: "India",
        items: [
          A("India overview", "/india"),
          A("Map", "/industry/map/india"),
          A("Projects", "/india#projects-h"),
          A("Investments", "/india#investments-h"),
          A("Companies", "/industry/companies"),
          A("Talent", "/india#talent-h"),
        ],
      },
      {
        title: "Top states",
        items: [
          A("Gujarat", "/india/states/gujarat"),
          A("Karnataka", "/india/states/karnataka"),
          A("Telangana", "/india/states/telangana"),
          A("Tamil Nadu", "/india/states/tamil-nadu"),
          A("Assam", "/india/states/assam"),
        ],
      },
    ],
  },
  {
    key: "supply-chain",
    href: "/supply-chain",
    label: "Supply chain",
    tagline: "Understand how the ecosystem connects.",
    landing: "existing",
    items: [
      A("Supply chain explorer", "/supply-chain", "Design → EDA/IP → equipment → materials → wafer → fab → packaging → testing → electronics → end markets."),
    ],
  },
  {
    key: "insights",
    href: "/insights",
    label: "Insights",
    tagline: "Understand what is changing.",
    landing: "existing",
    items: [
      A("Latest", "/insights", "Everything Semitree publishes."),
      SOON("India", "India-specific developments."),
      SOON("News", "Industry news."),
      SOON("Explainers", "Plain-language explainers."),
      SOON("Deep dives", "In-depth analysis."),
      SOON("Analysis", "Market and technology analysis."),
      SOON("Interviews", "Voices from the ecosystem."),
      A("Research", "/research", "Papers, references, and topics."),
    ],
  },
  {
    key: "opportunities",
    href: "/opportunities",
    label: "Opportunities",
    tagline: "Find the opportunities.",
    landing: "existing",
    items: [
      A("Problems worth solving", "/opportunities#problems-h", "Evidence-tagged problem database."),
      A("Supplier opportunities", "/opportunities#gaps-h", "Supplier categories with no verified player yet."),
      A("Market signals", "/opportunities#signals-h", "Reported signals — capital, projects, policy."),
      A("Emerging technologies", "/opportunities#tech-h", "Shifts worth tracking."),
      A("Submit a problem", "/submit", "Tell us about a gap or need."),
      SOON("Industry gaps", "Structural capability gaps."),
    ],
  },
  {
    key: "projects",
    href: "/projects",
    label: "Projects",
    tagline: "Semitree's ongoing ecosystem research.",
    landing: "existing",
    items: [
      A("India Semiconductor Map", "/projects/india-semiconductor-map", "Mapping India's ecosystem."),
      A("Company Database", "/projects/company-database", "The company registry."),
      A("Supplier Database", "/projects/supplier-database", "Mapping the supplier base."),
      A("Startup Tracker", "/projects/startup-tracker", "Tracking new companies."),
      A("Investment Tracker", "/projects/investment-tracker", "Where capital is flowing."),
      A("Manufacturing Tracker", "/projects/manufacturing-tracker", "Processes and facilities."),
      A("Supply Chain Explorer", "/projects/supply-chain-explorer", "The end-to-end chain."),
    ],
  },
];

/* ------------------------------------------------------------------ *
 * Primary navigation (Phase 1 revamp, 2026-12-05): Home, Learn, 3D Labs,
 * Projects, Quizzes, Explore India, Industry, Opportunities. Sign in / the
 * account menu sits on the right of the header (UserMenu).
 * ------------------------------------------------------------------ */

const ALL_IA_SECTIONS: IaSection[] = [
  {
    key: "home",
    href: "/",
    label: "Home",
    tagline: "Learn, explore and build semiconductors.",
    landing: "existing",
    items: [],
  },
  {
    key: "learn",
    href: "/semiconductors/learn",
    label: "Learn",
    tagline: "Courses, lessons and learning paths.",
    landing: "existing",
    items: [
      A("All topics", "/semiconductors/learn", "Ten topics, each with lessons, labs and a quiz."),
      A("How chips are made", "/semiconductors/learn/journey", "The wafer-to-chip journey."),
      A("Glossary", "/semiconductors/glossary", "Key terms explained simply."),
    ],
    menu: [
      {
        title: "Learning paths",
        items: [
          A("Semiconductor fundamentals", "/semiconductors/learn/category/fundamentals"),
          A("VLSI and chip design", "/semiconductors/learn/category/vlsi-design"),
          A("Manufacturing", "/semiconductors/learn/category/manufacturing"),
          A("Transistor technology", "/semiconductors/learn/category/transistors"),
          A("Packaging", "/semiconductors/learn/category/packaging"),
          A("Testing and validation", "/semiconductors/learn/category/testing"),
          A("All topics", "/semiconductors/learn"),
        ],
      },
      {
        title: "Guides and reference",
        items: [
          A("How chips are made", "/semiconductors/learn/journey"),
          A("Chip design", "/semiconductors/design"),
          A("Manufacturing steps", "/manufacturing"),
          A("Packaging", "/semiconductors/packaging"),
          A("Testing", "/semiconductors/testing"),
          A("Equipment", "/semiconductors/equipment"),
          A("Materials", "/semiconductors/materials"),
          A("Glossary", "/semiconductors/glossary"),
          A("Concepts", "/concepts"),
          A("Microfluidics", "/learn/microfluidics"),
        ],
      },
    ],
  },
  {
    key: "labs",
    href: "/lab",
    label: "3D Labs",
    tagline: "See how chips work, in 3D.",
    landing: "existing",
    items: [
      A("Inside a Chip", "/labs/inside-a-chip"),
      A("Transistor Lab", "/labs/transistor"),
      A("Wafer Manufacturing Lab", "/labs/manufacturing"),
      A("Logic Gate Lab", "/labs/logic-gates"),
      A("Chip Packaging Lab", "/lab/packaging"),
    ],
    menu: [
      {
        title: "Featured labs",
        items: [
          A("Inside a Chip", "/labs/inside-a-chip"),
          A("Transistor Lab", "/labs/transistor"),
          A("Wafer Manufacturing Lab", "/labs/manufacturing"),
          A("Logic Gate Lab", "/labs/logic-gates"),
          A("Chip Packaging Lab", "/lab/packaging"),
        ],
      },
      {
        title: "More labs",
        items: [
          A("Transistor simulator", "/labs/transistor-simulator"),
          A("Circuit builder", "/labs/circuit-builder"),
          A("CPU explorer", "/labs/cpu"),
          A("Wafer explorer", "/labs/manufacturing/wafer"),
          A("Process explorer", "/labs/manufacturing/process"),
          A("Wafer cross-section", "/labs/manufacturing/cross-section"),
        ],
      },
    ],
  },
  {
    key: "projects",
    href: "/projects",
    label: "Projects",
    tagline: "Hands-on projects and tools.",
    landing: "existing",
    items: [
      A("Hands-on projects", "/projects#build-h"),
      A("Calculators and tools", "/semiconductors/tools"),
    ],
    menu: [
      {
        title: "Hands-on projects",
        items: [
          A("Beginner", "/projects#beginner"),
          A("Intermediate", "/projects#intermediate"),
          A("Advanced", "/projects#advanced"),
        ],
      },
      {
        title: "Tools",
        items: [
          A("Semiconductor calculators", "/semiconductors/tools"),
          A("Manufacturing tools", "/semiconductors/tools?category=manufacturing"),
          A("Packaging tools", "/semiconductors/tools?category=packaging"),
          A("Device physics", "/semiconductors/tools?category=device-physics"),
        ],
      },
    ],
  },
  {
    key: "quizzes",
    href: "/semiconductors/learn/quiz",
    label: "Quizzes",
    tagline: "Test your knowledge.",
    landing: "existing",
    items: [],
  },
  {
    key: "india",
    href: "/india",
    label: "Explore India",
    tagline: "Understand India's semiconductor ecosystem.",
    landing: "existing",
    items: [
      A("India overview", "/india", "The ecosystem at a glance."),
      A("India semiconductor map", "/industry/map/india", "Projects and companies across India."),
      A("Projects and facilities", "/india#projects-h", "Announced fabs, ATMP and OSAT facilities."),
    ],
    menu: [
      {
        title: "India",
        items: [
          A("India overview", "/india"),
          A("Semiconductor map", "/industry/map/india"),
          A("Projects and facilities", "/india#projects-h"),
          A("Investments", "/india#investments-h"),
          A("Talent and institutes", "/india#talent-h"),
          A("Indian companies", "/industry/companies"),
        ],
      },
      {
        title: "Top states",
        items: [
          A("Gujarat", "/india/states/gujarat"),
          A("Karnataka", "/india/states/karnataka"),
          A("Telangana", "/india/states/telangana"),
          A("Tamil Nadu", "/india/states/tamil-nadu"),
          A("Assam", "/india/states/assam"),
        ],
      },
    ],
  },
  {
    key: "industry",
    href: "/industry",
    label: "Industry",
    tagline: "Understand the industry structure.",
    landing: "existing",
    items: [
      A("Value chain", "/supply-chain", "Design through end markets."),
      A("Company directory", "/industry/companies", "Companies across the ecosystem."),
      A("Suppliers", "/suppliers", "The supplier base."),
    ],
    menu: [
      {
        title: "Value chain",
        items: [
          A("Supply chain explorer", "/supply-chain"),
          A("Design", "/supply-chain/chip-design"),
          A("EDA / IP", "/supply-chain/eda"),
          A("Equipment", "/supply-chain/semiconductor-equipment"),
          A("Materials", "/supply-chain/raw-materials"),
          A("Fab", "/supply-chain/fab"),
          A("Packaging", "/supply-chain/packaging"),
          A("Testing", "/supply-chain/testing"),
          A("Electronics", "/supply-chain/electronics"),
        ],
      },
      {
        title: "Companies and research",
        items: [
          A("Company directory", "/industry/companies"),
          A("Supplier directory", "/suppliers"),
          A("Ecosystem graph", "/ecosystem"),
          A("Global map", "/industry/map"),
          A("Semitree research projects", "/projects#research-h"),
          SOON("Fabs"),
          SOON("OSAT / ATMP"),
          SOON("Startups"),
        ],
      },
    ],
  },
  {
    key: "opportunities",
    href: "/opportunities",
    label: "Opportunities",
    tagline: "Careers, problems worth solving and market signals.",
    landing: "existing",
    items: [
      A("Careers and skills", "/opportunities/careers", "Roles in the industry and what to learn for them."),
      A("Problems worth solving", "/opportunities#problems-h", "Evidence-tagged problem database."),
    ],
    menu: [
      {
        title: "Opportunities",
        items: [
          A("Careers and skills", "/opportunities/careers"),
          A("Student opportunities", "/opportunities/student"),
          A("Problems worth solving", "/opportunities#problems-h"),
          A("Supplier opportunities", "/opportunities#gaps-h"),
          A("Market signals", "/opportunities#signals-h"),
          A("Emerging technologies", "/opportunities#tech-h"),
          A("Submit a problem", "/submit"),
        ],
      },
    ],
  },
];

/**
 * Sections shown on the site. Hidden sections (see lib/features) are dropped,
 * along with any item or mega-menu entry that links into one.
 */
export const IA_SECTIONS: IaSection[] = ALL_IA_SECTIONS.filter(visibleLink).map((s) => ({
  ...s,
  items: s.items.filter(visibleLink),
  menu: s.menu?.map((g) => ({ ...g, items: g.items.filter(visibleLink) })),
}));

/** Utility links (header/footer), outside the primary section set. */
const ALL_IA_UTILITIES: IaItem[] = [
  A("Newsletter", "/newsletter", "Get ecosystem updates."),
  A("Submit an industry problem", "/submit", "Tell us what the ecosystem is missing."),
  A("About", "/about", "What Semitree is and why."),
];

export const IA_UTILITIES: IaItem[] = ALL_IA_UTILITIES.filter(visibleLink);

const visibleSection = (s: IaSection): IaSection => ({
  ...s,
  items: s.items.filter(visibleLink),
  menu: s.menu?.map((g) => ({ ...g, items: g.items.filter(visibleLink) })),
});

/** Previous sections, filtered the same way (for /explore and /companies). */
export const LEGACY_SECTIONS: IaSection[] = LEGACY_IA_SECTIONS.filter(visibleLink).map(visibleSection);

const BY_KEY = new Map(IA_SECTIONS.map((s) => [s.key, s]));
const LEGACY_BY_KEY = new Map(LEGACY_SECTIONS.map((s) => [s.key, s]));
/** A section by key: the current nav first, then the previous sections (explore, companies, supply-chain, insights). */
export function getIaSection(key: string): IaSection | undefined {
  return BY_KEY.get(key) ?? LEGACY_BY_KEY.get(key);
}
