/**
 * Student opportunities (Phase 11).
 *
 * Two kinds of item, never mixed up:
 *  - `verified: true`  : a real programme, course or event with an official source and the date we checked it.
 *  - `verified: false` : an educational example that shows what such an opportunity looks like. It has no
 *                        source, no dates and is never a listing; the page labels it clearly.
 *
 * No vacancies, stipends or salaries are stored here. Dates are only filled where the official source states them.
 */
export type OpportunityKind = "internship" | "workshop" | "hackathon" | "event" | "training" | "research";

export const KINDS: { id: OpportunityKind; label: string; blurb: string }[] = [
  { id: "internship", label: "Internships", blurb: "Short placements in a design centre, fab, OSAT or lab." },
  { id: "workshop", label: "Workshops", blurb: "Hands-on sessions of a day or a few days." },
  { id: "hackathon", label: "Hackathons", blurb: "Team challenges with a deadline and a finale." },
  { id: "event", label: "Events", blurb: "Conferences and exhibitions where students meet the industry." },
  { id: "training", label: "Training opportunities", blurb: "Courses and training programmes, many of them free." },
  { id: "research", label: "Research programmes", blurb: "Government and institutional programmes that support chip design research." },
];

export interface Opportunity {
  id: string;
  kind: OpportunityKind;
  title: string;
  organiser: string;
  summary: string;
  verified: boolean;
  /** Official source (verified items only). */
  source?: { label: string; url: string };
  /** When the official source published it (ISO date), where it says so. */
  published?: string;
  /** Application or registration window, where the source gives one. */
  opens?: string;
  deadline?: string;
  /** Event or programme dates, where the source gives them. */
  starts?: string;
  ends?: string;
  /** When Semitree last checked the source (ISO date). */
  lastVerified?: string;
  /** For an example: where on Semitree to practise the same skill. */
  practise?: { label: string; href: string };
}

const CHECKED = "2026-12-06";

export const OPPORTUNITIES: Opportunity[] = [
  {
    id: "semicon-india-2026",
    kind: "event",
    title: "SEMICON India 2026",
    organiser: "SEMI and the India Semiconductor Mission (official site)",
    summary: "India's semiconductor exhibition and conference, held at Yashobhoomi, Dwarka, New Delhi.",
    verified: true,
    source: { label: "SEMICON India (official site)", url: "https://www.semiconindia.org/" },
    starts: "2026-09-17",
    ends: "2026-09-19",
    lastVerified: CHECKED,
  },
  {
    id: "semicon-india-hackathon-2026",
    kind: "hackathon",
    title: "SEMICON India Hackathon 2026",
    organiser: "SEMICON India (official site)",
    summary: "A hackathon linked to SEMICON India 2026, with a finale at the event.",
    verified: true,
    source: { label: "SEMICON India (official site)", url: "https://www.semiconindia.org/" },
    opens: "2026-07-24",
    deadline: "2026-08-16",
    starts: "2026-09-17",
    ends: "2026-09-17",
    lastVerified: CHECKED,
  },
  {
    id: "nielit-smart-lab-free-courses",
    kind: "training",
    title: "SMART Lab free courses, NIELIT Calicut",
    organiser: "NIELIT Calicut",
    summary: "Free online courses in chip design and related topics, run at the SMART Lab set up under the Chips to Startup programme. Course dates differ, so check the course page.",
    verified: true,
    source: { label: "NIELIT Calicut: SMART Lab free courses", url: "https://nielit.gov.in/calicut/content/smart-lab-free-courses" },
    lastVerified: CHECKED,
  },
  {
    id: "nielit-vlsi-beginners",
    kind: "training",
    title: "VLSI for Beginners (SMART Lab free course)",
    organiser: "NIELIT Calicut",
    summary: "An introductory VLSI course for students starting out.",
    verified: true,
    source: { label: "NIELIT Calicut: VLSI for Beginners", url: "https://nielit.gov.in/calicut/content/vlsi-beginners" },
    lastVerified: CHECKED,
  },
  {
    id: "c2s-programme",
    kind: "research",
    title: "Chips to Startup (C2S) programme",
    organiser: "Ministry of Electronics and IT (MeitY)",
    summary: "A government programme that trains chip designers and gives institutions access to design tools and fabrication services.",
    verified: true,
    source: { label: "PIB document, January 2026", url: "https://static.pib.gov.in/WriteReadData/specificdocs/documents/2026/jan/doc2026118760301.pdf" },
    published: "2026-01",
    lastVerified: CHECKED,
  },
  {
    id: "chipin-centre",
    kind: "research",
    title: "ChipIN Centre, C-DAC Bengaluru",
    organiser: "C-DAC",
    summary: "A national centre that gives chip designers in India access to design tools and fabrication support. Access is through institutions and programmes, so read the official page.",
    verified: true,
    source: { label: "C-DAC Bengaluru centre", url: "https://cdac.in/?id=BL" },
    lastVerified: CHECKED,
  },
  {
    id: "ism-course-resources",
    kind: "training",
    title: "India Semiconductor Mission course resources",
    organiser: "India Semiconductor Mission",
    summary: "Course material and learning resources published by the mission.",
    verified: true,
    source: { label: "India Semiconductor Mission (official site)", url: "https://ism.gov.in/" },
    lastVerified: CHECKED,
  },
  /* ---- Educational examples: not listings, no source, no dates. ---- */
  {
    id: "example-internship",
    kind: "internship",
    title: "Example: summer internship in a design centre",
    organiser: "Not a real listing",
    summary: "A typical project is to write and verify a small block, such as a counter or an adder, and present the result to the team. Look for real ones on the official careers page of a company in the directory.",
    verified: false,
    practise: { label: "Read the RTL lesson", href: "/semiconductors/learn/rtl/" },
  },
  {
    id: "example-workshop",
    kind: "workshop",
    title: "Example: a one-day Verilog workshop",
    organiser: "Not a real listing",
    summary: "A college or training centre runs a day on writing a simple hardware description and simulating it. Ask your department or a nearby training centre what is planned.",
    verified: false,
    practise: { label: "Read the Verilog introduction", href: "/semiconductors/learn/verilog-introduction/" },
  },
  {
    id: "example-hackathon",
    kind: "hackathon",
    title: "Example: a chip-design hackathon task",
    organiser: "Not a real listing",
    summary: "Teams get a day to design and verify a small block, such as a 4-bit ALU, against a hidden test set.",
    verified: false,
    practise: { label: "Read the combinational circuits lesson", href: "/semiconductors/learn/combinational-circuits/" },
  },
];

export type OpportunityState = "open" | "closed" | "upcoming" | "ongoing" | "ended" | "check-source" | "example";

const day = (iso: string, end = false) => Date.parse(`${iso.length === 7 ? `${iso}-01` : iso}T${end ? "23:59:59" : "00:00:00"}+05:30`);

/** Where an item stands today, in India Standard Time. Examples and undated items never claim a state. */
export function stateOf(o: Opportunity, now: number = Date.now()): OpportunityState {
  if (!o.verified) return "example";
  if (o.opens && o.deadline) {
    if (now < day(o.opens)) return "upcoming";
    if (now <= day(o.deadline, true)) return "open";
    return "closed";
  }
  if (o.starts) {
    const end = day(o.ends ?? o.starts, true);
    if (now < day(o.starts)) return "upcoming";
    return now <= end ? "ongoing" : "ended";
  }
  return "check-source";
}

export const STATE_LABEL: Record<OpportunityState, string> = {
  open: "Applications open",
  closed: "Applications closed",
  upcoming: "Upcoming",
  ongoing: "Happening now",
  ended: "Ended",
  "check-source": "Dates not stated: check the source",
  example: "Educational example",
};

export const opportunitiesOfKind = (k: OpportunityKind) => OPPORTUNITIES.filter((o) => o.kind === k);
