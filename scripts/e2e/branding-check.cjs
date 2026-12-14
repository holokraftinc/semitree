/**
 * Browser check that a Chip Lab page shows no third-party program names (scripts/chip-lab/banned-terms.cjs).
 * Reads everything a learner can see or hear: the page text (including collapsed panels, but not scripts), the
 * title, and alt / title / aria-label / placeholder attributes, plus inline SVG titles.
 */
const { findBanned, isLegalPath } = require("../chip-lab/banned-terms.cjs");

async function pageText(page) {
  return page.evaluate(() => {
    const body = document.body.cloneNode(true);
    body.querySelectorAll("script, style, noscript, template").forEach((n) => n.remove());
    const attrs = [...document.querySelectorAll("[alt], [title], [aria-label], [placeholder]")]
      .flatMap((el) => ["alt", "title", "aria-label", "placeholder"].map((a) => el.getAttribute(a) || ""))
      .filter(Boolean);
    const meta = [...document.querySelectorAll('meta[name="description"], meta[property^="og:"]')].map((m) => m.getAttribute("content") || "");
    return [document.title, ...meta, body.textContent || "", ...attrs].join("\n");
  });
}

/** Throws when the page names a banned program; returns how many characters were checked. */
async function assertBranded(page, label = page.url()) {
  const path = new URL(page.url()).pathname;
  if (isLegalPath(path)) return 0;
  const text = await pageText(page);
  const hits = findBanned(text);
  if (hits.length) throw new Error(`${label}: third-party names shown: ${hits.slice(0, 5).map((h) => `${h.term} in "…${h.context}…"`).join("; ")}`);
  return text.length;
}

module.exports = { assertBranded, pageText };
