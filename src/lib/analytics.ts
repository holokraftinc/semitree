/**
 * Product analytics — typed event schema + a single privacy-conscious `track`
 * seam.
 *
 * PRIVACY: this layer sends ONLY the properties passed with each event (tool /
 * lesson / concept slugs, search terms, result counts). It sets no cookies,
 * assigns no user IDs, and collects no personal data. Search terms are user
 * input and are the point of the "what are users searching for" question — they
 * are not identifiers.
 *
 * `track` pushes events to `window.dataLayer` (for a future tag manager) and
 * logs in development. The Chip Lab discovery events (chip_lab_*) also go to the
 * site's Google Analytics property; see `send()` and docs/ANALYTICS.md.
 */

/**
 * The full product-analytics event schema. Each event's payload is exactly the
 * fields needed to answer the product questions in docs/ANALYTICS.md.
 */
export interface AnalyticsEventMap {
  /** A tool/calculator page was opened. → most-used & repeat-use tools. */
  tool_opened: { tool: string };
  /** A calculation produced a result. → active tool usage. */
  calculation_completed: { tool: string };
  /** A calculation failed validation / could not compute. → friction. */
  calculation_error: { tool: string; field?: string };
  /** A lesson page was opened. */
  lesson_opened: { lesson: string; level?: number };

  /** Learner reached the end of a topic's content. */
  learning_topic_completed: { topic: string; domain?: string };

  /** Clicked the next / previous topic in the learning sequence. */
  learning_next_clicked: { from: string; to: string };
  learning_previous_clicked: { from: string; to: string };
  /** A user followed a link from a lesson to a tool. → lessons that drive tools. */
  lesson_to_tool: { lesson: string; tool: string };
  /** A user followed a link from a tool to a lesson. → tools that drive learning. */
  tool_to_lesson: { tool: string; lesson: string };
  /** A search was run (after debounce). → what users search for. */
  search_performed: { query: string; results: number };
  /** A search returned nothing. → gaps in content/tools. */
  search_no_result: { query: string };
  /** A resource link was clicked. */
  resource_clicked: { resource: string; kind?: string };
  /** A directory listing was clicked. */
  directory_clicked: { entry: string; type?: string };
  /** The newsletter signup was submitted. */
  newsletter_clicked: { location?: string };
  /** The Manufacturing Explorer index was opened. */
  manufacturing_opened: Record<string, never>;
  /** A manufacturing process page was opened. */
  manufacturing_process_opened: { process: string };
  /** The Supply Chain Explorer index was opened. */
  supply_chain_opened: Record<string, never>;
  /** A supply-chain stage page was opened. */
  supply_chain_stage_opened: { stage: string };
  /** The research hub was opened. */
  research_hub_opened: Record<string, never>;
  /** A research topic page was opened. */
  research_topic_opened: { topic: string };
  /** The blog index was opened. */
  blog_opened: Record<string, never>;
  /** An article was opened. */
  article_opened: { article: string; type: string };
  /** A newsletter issue was opened. */
  newsletter_issue_opened: { issue: string };

  // Chip Lab discovery (docs/ANALYTICS.md): does a visitor find Chip Lab, read about it, sign in and get in?
  // Only where on the site it happened and which sign-in method, never a design, its name, code or the user.
  /** A Chip Lab link in the header, phone menu or footer was clicked. */
  chip_lab_nav_clicked: { placement: ChipLabNavPlacement };
  /** An "Explore Chip Lab" call to action was clicked (homepage, a lesson, …). */
  chip_lab_explore_clicked: { placement: ChipLabCtaPlacement };
  /** The public introduction at /chip-lab/ was shown to a visitor. */
  chip_lab_overview_viewed: Record<string, never>;
  /** A "Sign in" call to action for Chip Lab was clicked. */
  chip_lab_sign_in_clicked: { placement: "home" | "overview_hero" | "overview_final" };
  /** A sign-in was started from Chip Lab. */
  chip_lab_sign_in_started: { method: ChipLabSignInMethod };
  /** A sign-in started from Chip Lab succeeded. */
  chip_lab_signed_in: { method: ChipLabSignInMethod };
  /** An account opened the Chip Lab workspace for the very first time. */
  chip_lab_first_opened: Record<string, never>;
}

export type ChipLabNavPlacement = "header" | "menu" | "footer";
export type ChipLabCtaPlacement = "home" | "overview_hero" | "lesson" | "learning_path" | "design_guide" | "explore" | "about";
export type ChipLabSignInMethod = "google" | "email_code" | "phone_code" | "password";

export type AnalyticsEvent = keyof AnalyticsEventMap;

type Gtag = (command: "event", name: string, params: Record<string, unknown>) => void;

/** Events that happened before Google Analytics had loaded; public/security/ga-init.js says when it has. */
let waiting: (() => void)[] | null = null;

/**
 * Sends one event to the site's Google Analytics property (GoogleAnalytics.tsx). A plain dataLayer push, as below,
 * is only read by a tag manager, so gtag has to be called. The page address goes without its query and fragment:
 * those can hold a design's id or the page someone is signing in to reach.
 */
function sendToGoogle(event: string, props: Record<string, unknown>): void {
  const w = window as typeof window & { gtag?: Gtag };
  const params = { ...props, page_location: w.location.origin + w.location.pathname };
  const go = () => w.gtag?.("event", event, params);
  if (w.gtag) return go();
  if (!waiting) {
    waiting = [];
    w.addEventListener("semitree:analytics-ready", () => waiting?.splice(0).forEach((f) => f()), { once: true });
  }
  if (waiting.length < 20) waiting.push(go);
}

/**
 * The one place a real provider is wired. Every event goes to dataLayer and the dev log; only the Chip Lab discovery
 * events also go to Google Analytics (the older events, which include search terms, never have).
 */
function send(event: AnalyticsEvent, props: Record<string, unknown>): void {
  const w = window as typeof window & { dataLayer?: unknown[] };
  try {
    (w.dataLayer ||= []).push({ event, ...props });
    if (event.startsWith("chip_lab_")) sendToGoogle(event, props);
  } catch {
    // never let analytics break the UI
  }
  if (process.env.NODE_ENV !== "production") {
    // eslint-disable-next-line no-console
    console.debug("[analytics]", event, props);
  }
}

/** Track a product event. Type-safe: payload must match the event's schema. */
export function track<E extends AnalyticsEvent>(
  event: E,
  props: AnalyticsEventMap[E],
): void {
  if (typeof window === "undefined") return;
  send(event, props as Record<string, unknown>);
}
