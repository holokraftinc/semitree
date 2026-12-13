/**
 * Domain model — the core of Semitree's multi-domain architecture.
 *
 * A **Domain** is a self-contained knowledge/tools area (e.g. Semiconductors). Everything domain-specific is expressed as *data* here, so
 * new domains are added by registering a Domain object — not by rewriting UI.
 *
 * This layer is additive and does not change existing routes. A domain can be
 * `rootMounted` (served at the site root) or live under its own base path
 * (`/{slug}/…`). The Microfluidics domain, which was root-mounted, was removed
 * on 2026-12-13 (docs/MICROFLUIDICS_REMOVAL.md).
 */

export type DomainStatus = "live" | "planned";

export type DomainId = "semiconductors";

/** A section within a domain (Learn, Tools, Manufacturing, …). */
export interface DomainSection {
  /** Stable key, e.g. "learn", "tools", "manufacturing". */
  key: string;
  label: string;
  status: DomainStatus;
  /** Current live route, when the section exists. Omitted for planned sections. */
  href?: string;
  description?: string;
}

export interface Domain {
  id: DomainId;
  name: string;
  /** URL-safe base slug for the domain (future base path `/{slug}`). */
  slug: string;
  tagline: string;
  status: DomainStatus;
  /**
   * True when this domain is currently served at the site ROOT (no /{slug}
   * prefix). At most one domain should be root-mounted at a time.
   */
  rootMounted?: boolean;
  sections: DomainSection[];
}
