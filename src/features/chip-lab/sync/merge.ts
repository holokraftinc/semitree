/**
 * What two devices did to one project since the revision both had, put together file by file. A file only one side touched
 * is taken from that side. A file both touched differently is a conflict: nothing here mixes the lines of two texts, and
 * nothing is chosen by date. The Mac app has the same rules in desktop/src-tauri/src/sync/merge.rs; merge-cases.json holds
 * the cases that both are tested with.
 */

export interface FileState {
  /** The file's id in the account. */
  id: string;
  path: string;
  /** Whatever tells two contents apart: the SHA-256, or the text itself. */
  content: string;
}

export type ConflictKind =
  | "changed-both"
  /** Both renamed it, each to another name. */
  | "renamed-both"
  /** Changed here, deleted in the other copy. */
  | "deleted-there"
  | "deleted-here"
  /** Two different files with one name. */
  | "same-name";

export interface MergeConflict {
  kind: ConflictKind;
  path: string;
  mine: FileState | null;
  theirs: FileState | null;
}

export interface Merged {
  /** In the order of their paths. With conflicts and no preference, what is undecided is as in `theirs`. */
  files: FileState[];
  conflicts: MergeConflict[];
}

export type Side = "mine" | "theirs";

const same = (a: FileState | undefined, b: FileState | undefined) => a === b || (!!a && !!b && a.path === b.path && a.content === b.content);
const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** `prefer` settles conflicts: that side's version of the file is taken, everything else is merged as usual. */
export function mergeProjects(base: FileState[], mine: FileState[], theirs: FileState[], prefer?: Side): Merged {
  const [b, m, t] = [base, mine, theirs].map((l) => new Map(l.map((f) => [f.id, f])));
  const conflicts: MergeConflict[] = [];
  const out: FileState[] = [];
  const pick = (kind: ConflictKind, x: FileState | undefined, y: FileState | undefined) => {
    conflicts.push({ kind, path: (y ?? x)!.path, mine: x ?? null, theirs: y ?? null });
    return prefer === "mine" ? x : y;
  };
  for (const id of new Set([...b.keys(), ...m.keys(), ...t.keys()])) {
    const [was, x, y] = [b.get(id), m.get(id), t.get(id)];
    let result: FileState | undefined;
    if (same(x, was) || same(x, y)) result = y;
    else if (same(y, was)) result = x;
    else if (!x || !y) result = pick(y ? "deleted-here" : "deleted-there", x, y);
    else {
      // Both have it, and both did something: the name and the content are settled one by one.
      const content = x.content === y.content || x.content === was?.content ? y.content : y.content === was?.content ? x.content : pick("changed-both", x, y)!.content;
      const path = x.path === y.path || x.path === was?.path ? y.path : y.path === was?.path ? x.path : pick("renamed-both", x, y)!.path;
      result = { id, path, content };
    }
    if (result) out.push(result);
  }
  // Two files that ended up with one name. The one that has it in the account keeps its id.
  const holder = (f: FileState) => Number(t.get(f.id)?.path === f.path);
  const files: FileState[] = [];
  for (const f of out.sort((p, q) => byPath(p, q) || holder(q) - holder(p))) {
    const there = files.at(-1);
    if (there?.path !== f.path) files.push({ ...f });
    else if (there.content !== f.content) there.content = pick("same-name", f, there)!.content;
  }
  return { files, conflicts };
}

/**
 * Gives the files of an editor, which knows only names, their ids: the same name is the same file, `renamed` ({ new name:
 * old name }) says which one was renamed, and a file whose very text is now under another name was renamed too. The rest is new.
 */
export function identify(base: FileState[], files: Record<string, string>, renamed: Record<string, string> = {}, newId: () => string = () => crypto.randomUUID()): FileState[] {
  const left = new Map(base.map((f) => [f.path, f]));
  const ids = new Map<string, string>();
  const take = (path: string, from: FileState | undefined) => {
    if (!from) return;
    ids.set(path, from.id);
    left.delete(from.path);
  };
  const paths = Object.keys(files).sort();
  for (const p of paths) if (renamed[p] !== undefined) take(p, left.get(renamed[p]));
  for (const p of paths) if (!ids.has(p)) take(p, left.get(p));
  for (const p of paths) if (!ids.has(p)) take(p, [...left.values()].find((f) => f.content === files[p]));
  return paths.map((path) => ({ id: ids.get(path) ?? newId(), path, content: files[path] }));
}
