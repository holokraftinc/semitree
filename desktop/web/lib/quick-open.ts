/** What Quick Open (⌘P) can go to, and which of it fits what was typed. */
export interface Target {
  kind: "file" | "recent" | "project";
  /** What is compared with the typed text, and shown first: a file's path, or a project's name. */
  name: string;
  project: string;
  /** Said beside it: the project of a file elsewhere. */
  about?: string;
}

/** "rtl/alu.sv:42" is line 42 of a file; ":42" a line of the file in front. */
export function readQuery(typed: string): { text: string; line: number | null } {
  const m = /^(.*?):(\d{1,7})?$/.exec(typed.trim());
  return m ? { text: m[1].trim(), line: m[2] ? Math.max(1, Number(m[2])) : null } : { text: typed.trim(), line: null };
}

/**
 * How well a name fits, or null if it doesn't: every letter in order, better where they follow each other, begin a word,
 * or are in the file's own name instead of its folder's.
 */
export function fit(text: string, name: string): number | null {
  if (!text) return 0;
  const want = text.toLowerCase().replace(/\s+/g, "");
  const have = name.toLowerCase();
  const base = have.lastIndexOf("/") + 1;
  const whole = have.indexOf(want, base);
  if (whole >= 0) return 1000 - (whole - base) * 2 - (have.length - base - want.length) - (have.length - want.length) / 100;
  let score = 0;
  let at = 0;
  let before = -2;
  for (const c of want) {
    const i = have.indexOf(c, at);
    if (i < 0) return null;
    score += i === before + 1 ? 8 : i === 0 || /[^a-z0-9]/.test(have[i - 1]) ? 6 : 1;
    if (i >= base) score += 2;
    before = i;
    at = i + 1;
  }
  return score - have.length / 100;
}

const ORDER = { file: 2, recent: 1, project: 0 };

export function pick(targets: Target[], text: string, most = 50): Target[] {
  return targets
    .flatMap((t, i) => {
      const f = fit(text, t.name);
      return f === null ? [] : [{ t, i, f: f + ORDER[t.kind] * 3 }];
    })
    .sort((a, b) => b.f - a.f || a.i - b.i)
    .slice(0, most)
    .map((x) => x.t);
}
