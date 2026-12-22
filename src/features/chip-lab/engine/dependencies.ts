/**
 * Which file needs which, for the files of one compile: includes, packages, and modules, with what is missing and
 * the order the files are compiled in.
 *
 * Read from the text, so it is a guide: the compiler has the last word. Modules made by macros aren't seen, and a
 * module that isn't in the project is left for the compiler to report, because in the text alone it can't be told
 * apart from other uses of a name.
 */
import { allDeclarations, duplicateDeclarations, includesOf, moduleUses, orderFacts, orderFiles, resolveInclude, type OrderedFiles, type ProjectModule } from "../workspace/project-build";
import { isHdl, isHeader } from "../workspace/project-files";

export interface FileDependencies {
  path: string;
  declares: { name: string; kind: ProjectModule["kind"] }[];
  /** `include lines; `path` is null when the file isn't in the project. */
  includes: { name: string; line: number; path: string | null }[];
  /** Modules, interfaces and packages it uses from other files. */
  uses: { name: string; kind: ProjectModule["kind"]; path: string; line: number }[];
}

export interface DependencyReport {
  files: FileDependencies[];
  /** Compile order, and why a file had to come later. */
  order: string[];
  reasons: OrderedFiles["reasons"];
  cycle: string[];
  missingIncludes: { file: string; line: number; name: string }[];
  duplicates: { name: string; kind: string; places: { file: string; line: number }[] }[];
  /** Include files no compiled file pulls in. */
  unusedHeaders: string[];
}

export function resolveDependencies(files: Record<string, string>, compiled: string[], opts: { includeDirs: string[]; defines: Record<string, string> }): DependencyReport {
  const ordered = orderFiles(files, compiled, opts);
  const where = new Map<string, ProjectModule>();
  for (const d of allDeclarations(files)) if (compiled.includes(d.file) && !where.has(d.name)) where.set(d.name, d);

  // The compiled files, then every include file they reach.
  const reached = [...ordered.order];
  for (let i = 0; i < reached.length; i++)
    for (const inc of includesOf(files[reached[i]])) {
      const at = resolveInclude(files, reached[i], inc.name, opts.includeDirs);
      if (at && !reached.includes(at)) reached.push(at);
    }

  const report = reached.map((path): FileDependencies => {
    const uses = new Map<string, FileDependencies["uses"][number]>();
    const add = (name: string, line: number, want: (k: ProjectModule["kind"]) => boolean) => {
      const d = where.get(name);
      if (d && d.file !== path && want(d.kind) && !uses.has(name)) uses.set(name, { name, kind: d.kind, path: d.file, line });
    };
    for (const [name, line] of moduleUses(path, files[path])) add(name, line, (k) => k !== "package");
    for (const [name, line] of orderFacts(path, files[path]).packages) add(name, line, (k) => k === "package");
    return {
      path,
      declares: [...where.values()].filter((d) => d.file === path).map((d) => ({ name: d.name, kind: d.kind })),
      includes: includesOf(files[path]).map((i) => ({ ...i, path: resolveInclude(files, path, i.name, opts.includeDirs) })),
      uses: [...uses.values()],
    };
  });
  return {
    files: report,
    ...ordered,
    missingIncludes: report.flatMap((f) => f.includes.filter((i) => !i.path).map((i) => ({ file: f.path, line: i.line, name: i.name }))),
    duplicates: duplicateDeclarations(files, compiled).map((d) => ({ name: d.name, kind: d.kind, places: d.places.map((x) => ({ file: x.file, line: x.line })) })),
    unusedHeaders: Object.keys(files).filter((p) => isHdl(p) && isHeader(p) && !reached.includes(p)),
  };
}
