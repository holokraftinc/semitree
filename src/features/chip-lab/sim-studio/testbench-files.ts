/** Uploading a testbench: where the file goes and what it is called. Nothing is ever replaced. */
import { cleanPath, type Candidate } from "../workspace/project-import";
import { baseName, freePath, isHeader, isTestbenchName, pathProblem } from "../workspace/project-files";

export const TESTBENCH_UPLOAD = /\.(v|vh|sv|svh)$/i;

/**
 * A project tells testbenches from design files by name (counter_tb.v, tb_counter.sv), so an uploaded testbench called
 * anything else gets _tb, or it would be compiled as part of the design.
 */
export function testbenchUpload(c: Candidate, folder: string, files: string[], folders: string[]): { path: string; text: string; note: string } | { problem: string } {
  const no = (why: string) => ({ problem: `${c.source} wasn't added: ${why}` });
  if (!TESTBENCH_UPLOAD.test(c.source)) return no("a testbench is a .v, .sv, .vh or .svh file.");
  if (c.problem || c.text === undefined) return no(c.problem ?? "it couldn't be read.");
  const clean = cleanPath(baseName(c.source));
  if ("problem" in clean) return no(clean.problem);
  const name = isHeader(clean.path) || isTestbenchName(clean.path) ? clean.path : clean.path.replace(/(\.[^.]+)$/, "_tb$1");
  const wanted = folder ? `${folder}/${name}` : name;
  const path = [...files, ...folders].some((f) => f.toLowerCase() === wanted.toLowerCase()) ? freePath(wanted, [...files, ...folders]) : wanted;
  const problem = pathProblem(path, files, folders, "file");
  if (problem) return no(problem);
  const why = path !== wanted ? " (that name was taken, and nothing is replaced)" : name !== clean.path ? " (testbenches are recognised by _tb in their name)" : "";
  return { path, text: c.text, note: `Added ${path}${path.endsWith(c.source) ? "" : ` from ${c.source}`}${why}.` };
}
