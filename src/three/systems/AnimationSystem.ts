/**
 * Time-based animation helpers (no React). The engine runs with an on-demand
 * frame loop, so animations step only while something is moving and request
 * new frames until they settle.
 */

/** Move `current` towards `target` at a constant rate (full range in `duration` s). */
export function stepToward(current: number, target: number, dt: number, duration: number): number {
  if (duration <= 0) return target;
  const step = dt / duration;
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
}

/** Smooth ease-in-out for a linear 0..1 progress. */
export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Animated scalar with eased display value. `linear` advances at a constant
 * rate; `value` is eased between the start and end of the current transition.
 */
export class AnimatedValue {
  private linear: number;
  private from: number;
  private to: number;
  constructor(initial = 0, public duration = 0.9) {
    this.linear = initial;
    this.from = initial;
    this.to = initial;
  }
  /** Current eased value. */
  get value(): number {
    if (this.from === this.to) return this.to;
    const span = this.to - this.from;
    const t = (this.linear - this.from) / span;
    return this.from + span * easeInOut(t);
  }
  get target(): number {
    return this.to;
  }
  get animating(): boolean {
    return this.linear !== this.to;
  }
  set(target: number, immediate = false): void {
    if (immediate) {
      this.linear = this.from = this.to = target;
      return;
    }
    if (target === this.to) return;
    // Restart the eased segment from where we are now (supports reversal mid-way).
    const now = this.value;
    this.from = now;
    this.linear = now;
    this.to = target;
  }
  /** Advance by dt seconds. Returns true while still animating. */
  tick(dt: number): boolean {
    if (!this.animating) return false;
    const span = Math.abs(this.to - this.from) || 1;
    this.linear = stepToward(this.linear, this.to, dt, this.duration * span);
    if (this.linear === this.to) this.from = this.to;
    return this.animating;
  }
}
