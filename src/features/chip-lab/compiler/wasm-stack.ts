/**
 * Gives the compiler and simulator programs a bigger stack.
 *
 * They are built with Emscripten's default of 64 KB, and they handle nested code by calling themselves: an "else if"
 * chain of 24 branches, or modules nested 40 deep, was already too much. There is no guard at the end of that stack, so
 * the program wrote over its own data and stopped with an unrelated error.
 *
 * In memory the program has its data, then the stack (growing down), then the heap (growing up). The end of the stack is
 * the start of the heap, and that number is in two places: the stack pointer, and one word of the program's data, from
 * which the heap is given out. Both are moved up here by the same amount, before the program has run, so the room
 * between them becomes stack. Nothing is done unless that word is found exactly once.
 */
import type { ToolName } from "./wasm-loader";

/** Far more than any project within the size limits needs, and still inside the 16 MB each program starts with. */
export const EXTRA_STACK_BYTES = 8 * 1024 * 1024;

/** Memory that must be left for the heap to start with; it grows by itself after that. */
const HEAP_LEFT = 2 * 1024 * 1024;

/** What `_emscripten_stack_alloc` is called in each program of the pinned version (the loaders' `assignWasmExports`). */
const STACK_ALLOC: Record<ToolName, string> = { ivlpp: "o", ivl: "C", vvp: "z" };

/** True when the stack was enlarged; false leaves the program exactly as it was. */
export function enlargeStack(tool: ToolName, instance: WebAssembly.Instance, extra = EXTRA_STACK_BYTES): boolean {
  const alloc = instance.exports[STACK_ALLOC[tool]];
  const memory = Object.values(instance.exports).find((e): e is WebAssembly.Memory => e instanceof WebAssembly.Memory);
  if (typeof alloc !== "function" || alloc.length !== 1 || !memory) return false;
  // Asking for nothing answers with the stack pointer, which at this point is the stack's end.
  const end = (alloc as (bytes: number) => number)(0);
  if (!Number.isInteger(end) || end <= 0 || end % 16 !== 0 || end + extra + HEAP_LEFT > memory.buffer.byteLength) return false;
  const words = new Int32Array(memory.buffer, 0, end >> 2);
  const at = words.indexOf(end);
  if (at < 0 || words.indexOf(end, at + 1) >= 0) return false;
  words[at] = end + extra;
  // Taking a negative amount moves the stack pointer up.
  return (alloc as (bytes: number) => number)(-extra) === end + extra;
}
