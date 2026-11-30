/**
 * Label decluttering (pure). Given projected label candidates, keep the
 * highest-priority labels that don't overlap, and drop labels for components
 * that are too small on screen (zoomed out) unless selected or hovered.
 */
export interface LabelCandidate {
  id: string;
  /** Anchor in CSS px. */
  x: number;
  y: number;
  /** Estimated label box size in px. */
  width: number;
  height: number;
  priority: number;
  /** On-screen size of the component (px). */
  screenSize: number;
  inView: boolean;
  pinned: boolean;
}

export const MIN_COMPONENT_PX = 36;

export function layoutLabels(candidates: LabelCandidate[], viewport: { width: number; height: number }): Set<string> {
  const accepted = new Set<string>();
  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const sorted = [...candidates].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.priority - a.priority || b.screenSize - a.screenSize);
  for (const c of sorted) {
    if (!c.inView) continue;
    if (!c.pinned && c.screenSize < MIN_COMPONENT_PX) continue;
    // Label sits centred above its anchor.
    const box = { x0: c.x - c.width / 2, y0: c.y - c.height - 6, x1: c.x + c.width / 2, y1: c.y - 6 };
    if (!c.pinned && (box.x1 < 0 || box.x0 > viewport.width || box.y1 < 0 || box.y0 > viewport.height)) continue;
    const overlaps = boxes.some((b) => box.x0 < b.x1 + 4 && box.x1 + 4 > b.x0 && box.y0 < b.y1 + 2 && box.y1 + 2 > b.y0);
    if (overlaps && !c.pinned) continue;
    boxes.push(box);
    accepted.add(c.id);
  }
  return accepted;
}

/** Rough width of a label in px for 12px system-ui text. */
export function estimateLabelWidth(text: string): number {
  return Math.min(260, 18 + text.length * 6.6);
}
