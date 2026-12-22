/**
 * Plain-language explanations for common Icarus Verilog messages.
 *
 * An explanation is shown under the compiler's own message, never instead of it. It is matched on the message the
 * real compiler printed; the source text is only read to point at a likely line (for example the line before a
 * syntax error that has no semicolon). Every explanation says "likely" where it is a guess.
 */
import type { Diagnostic } from "./compiler-types";

export type ExplanationKind =
  | "missing-semicolon"
  | "missing-endmodule"
  | "undeclared-signal"
  | "implicit-net"
  | "port-connection"
  | "unknown-module"
  | "width-mismatch"
  | "not-assignable"
  | "root-not-found"
  | "no-top"
  | "include-not-found"
  | "unsupported"
  | "unknown-parameter"
  | "duplicate-declaration"
  | "invalid-syntax"
  | "no-delay-loop";

export interface Explanation {
  kind: ExplanationKind;
  title: string;
  /** What the message means, for someone new to Verilog. */
  text: string;
  /** What to try. */
  fix: string;
  /** A line (1-based, same file) that is more likely to hold the mistake than the one the compiler named. */
  likelyLine?: number;
}

/** Strips // and /* *\/ comments and string contents, keeping line breaks, so keyword counts and line ends are honest. */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
    } else if (c === '"') {
      out += '""';
      i++;
      while (i < src.length && src[i] !== '"' && src[i] !== "\n") i += src[i] === "\\" ? 2 : 1;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const count = (s: string, re: RegExp) => (s.match(re) || []).length;

/** Lines that legitimately end without a semicolon. */
const OPENS = /(\bbegin|\bfork|\bcase\s*\(.*\)|\bcasex\s*\(.*\)|\bcasez\s*\(.*\)|\belse|\bdo|[,(\[{:]|\bgenerate|\bendcase|\bend|\bendgenerate|\bendmodule|\bendfunction|\bendtask|\bjoin)$/;
const HEADER = /^\s*(always|initial|if|for|while|repeat|forever|else|`|module\b|function\b|task\b)/;

/**
 * For a syntax error reported at `line`, the closest line above it that looks like a statement missing its
 * semicolon, or undefined.
 */
export function lineMissingSemicolon(src: string, line: number): number | undefined {
  const lines = stripComments(src).split("\n");
  for (let i = Math.min(line - 2, lines.length - 1); i >= 0 && i >= line - 6; i--) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t.endsWith(";")) return undefined;
    if (OPENS.test(t) || HEADER.test(t) || /\)$/.test(t) && /^\s*(always|if|for|while|repeat|case|@)/.test(t)) return undefined;
    // Inside an open ( … ), such as a port list, a line ending without ";" is normal.
    const before = lines.slice(0, i + 1).join("\n");
    if (count(before, /\(/g) > count(before, /\)/g)) return undefined;
    // A declaration, an assignment or an instance that just stops.
    if (/[\w)\]'"]$/.test(t)) return i + 1;
    return undefined;
  }
  return undefined;
}

/** Whether a file has more `module` than `endmodule` keywords (comments and strings ignored). */
export function missingEndmodule(src: string): boolean {
  const code = stripComments(src);
  return count(code, /\b(module|macromodule)\b/g) > count(code, /\bendmodule\b/g);
}

/**
 * Explains one diagnostic. `source` is the text of the file the diagnostic names (if any); `all` is every
 * diagnostic of the compile, for context (a "syntax error" line is often followed by a more specific one).
 */
export function explain(d: Diagnostic, source: string | undefined, all: Diagnostic[] = []): Explanation | null {
  if (d.severity === "info") return null;
  const m = d.message;
  let r: RegExpExecArray | null;

  if ((r = /Unable to bind (?:wire\/reg\/memory|parameter|wire\/reg) [`'"]?([\w$.]+)'? in [`'"]?([\w$.]+)'?/.exec(m))) {
    return {
      kind: "undeclared-signal",
      title: `"${r[1]}" is not declared`,
      text: `The code uses a signal called ${r[1]}, but module ${r[2]} has no wire, reg, port or parameter with that name.`,
      fix: `Check the spelling (Verilog is case-sensitive), or declare it first, for example "wire ${r[1]};", or add it to the port list.`,
    };
  }
  if (/Unable to elaborate r-value/.test(m) && all.some((o) => o !== d && o.line === d.line && o.file === d.file && /Unable to bind/.test(o.message))) {
    return {
      kind: "undeclared-signal",
      title: "Follows from the undeclared signal",
      text: "The compiler couldn't work out the right-hand side of this assignment because a name in it is not declared (see the message above).",
      fix: "Fix the undeclared name and this message goes away too.",
    };
  }
  if ((r = /implicit definition of wire '?([\w$]+)'?/.exec(m))) {
    return {
      kind: "implicit-net",
      title: `"${r[1]}" was never declared`,
      text: `Verilog quietly created a 1-bit wire called ${r[1]} because it was used without a declaration. This is often a typo, and the wire will not be connected to what you meant.`,
      fix: `Declare it with the right width, or fix the spelling to match an existing signal.`,
    };
  }
  if ((r = /port [`'"]*([\w$]+)'* is not a port of ([\w$.]+)/.exec(m))) {
    return {
      kind: "port-connection",
      title: `"${r[1]}" is not a port of this module`,
      text: `The instance ${r[2]} connects a port named .${r[1]}(…), but the module it instantiates has no port with that name.`,
      fix: "Open the module's port list and use exactly the same port names in the instance.",
    };
  }
  if ((r = /Wrong number of ports\. Expecting (?:at most )?(\d+), got (\d+)/.exec(m))) {
    return {
      kind: "port-connection",
      title: "Wrong number of port connections",
      text: `The module has ${r[1]} ports, but this instance connects ${r[2]}. With connections by position, every port needs one, in order.`,
      fix: "Match the module's port list, or connect by name: .a(a), .b(b), .y(y), which is easier to get right.",
    };
  }
  if ((r = /dangling input port (\d+) \(([\w$]+)\)/.exec(m))) {
    return {
      kind: "port-connection",
      title: `Input "${r[2]}" is not connected`,
      text: `This instance leaves input port ${r[2]} unconnected, so inside the module it floats (reads as z or x).`,
      fix: `Connect it, for example .${r[2]}(some_signal).`,
    };
  }
  if ((r = /Unknown module type: ([\w$]+)/.exec(m))) {
    return {
      kind: "unknown-module",
      title: `No module called "${r[1]}"`,
      text: `This line instantiates ${r[1]}, but no file in this compile defines a module with that name.`,
      fix: "Check the spelling against the module line in your Design file, and that the module is in a file being compiled.",
    };
  }
  if ((r = /Port (\d+) \(([\w$]+)\) of (?:module )?([\w$]+) expects (\d+) bit(?:s|\(s\))?, (?:got|given) (\d+)/.exec(m))) {
    const exp = Number(r[4]);
    const got = Number(r[5]);
    return {
      kind: "width-mismatch",
      title: "Width mismatch on a port",
      text: `Port ${r[2]} of ${r[3]} is ${exp} bit${exp === 1 ? "" : "s"} wide, but the signal connected to it is ${got} bit${got === 1 ? "" : "s"}. ${got > exp ? "The extra high bits are dropped." : "The missing high bits are filled in."}`,
      fix: `Make both sides the same width, for example declare the signal as [${exp - 1}:0], or select the bits you mean, such as sig[${exp - 1}:0].`,
    };
  }
  if (/(expects|got|given) \d+ bit|width mismatch|Padding \d+ high bits|Pruning \d+ high bits|out of range/i.test(m)) {
    return {
      kind: "width-mismatch",
      title: "Width mismatch",
      text: "Two things that are joined here have different numbers of bits, or a bit select is outside a signal's range.",
      fix: "Compare the declared widths ([msb:lsb]) on both sides and make them match.",
    };
  }
  if ((r = /'?([\w$.]+)'? is not a valid l-value/.exec(m))) {
    const wire = d.notes.some((n) => /declared here as (?:a )?wire/.test(n));
    return {
      kind: "not-assignable",
      title: `Can't assign to "${r[1]}" here`,
      text: wire
        ? `${r[1]} is a wire. Inside an always or initial block you can only assign to a reg (or logic in SystemVerilog).`
        : `${r[1]} can't be assigned in this place.`,
      fix: wire ? `Declare it as reg (for an output: "output reg ${r[1].split(".").pop()}"), or drive it with "assign" outside the block.` : "Assign to a reg inside always/initial blocks, and use assign for wires.",
    };
  }
  if (/always process does not have any delay/.test(m)) {
    return {
      kind: "no-delay-loop",
      title: "This always block would loop forever",
      text: "An always block starts again as soon as it ends. With no #delay or @(...) inside, simulated time could never move on, so the simulator would hang.",
      fix: "Add what it should wait for: always #5 clk = ~clk; for a clock, always @(posedge clk) for registers, or always @(*) for combinational logic.",
    };
  }
  if ((r = /Unable to find the root module "([\w$]+)"/.exec(m))) {
    return {
      kind: "root-not-found",
      title: `No module called "${r[1]}" to start from`,
      text: `The compile was asked to start from module ${r[1]} (the top-level module), but none of the files defines it.`,
      fix: "Check the top-level module name, or rename the module so they match.",
    };
  }
  if (/No top level modules/.test(m)) {
    return {
      kind: "no-top",
      title: "No top-level module",
      text: "Every module is instantiated by another one, so there's nowhere to start (this often means a module instantiates itself).",
      fix: "Check the instances, or choose a top-level module.",
    };
  }
  if ((r = /Include file (\S+) not found/.exec(m))) {
    return {
      kind: "include-not-found",
      title: `Can't find ${r[1]}`,
      text: "`include copies another file in, but that file isn't part of this compile.",
      fix: "Remove the `include line, or paste what it should include into this file.",
    };
  }
  if (d.limitation) {
    return {
      kind: "unsupported",
      title: "Handled in a simplified way",
      text: "Your code is valid and it compiled. The Semitree RTL Compiler handles this construct more simply than the language describes, and says how in its message.",
      fix: "Usually nothing. If the message matters for your design, write that part another way.",
    };
  }
  if ((r = /parameter [`']?([\w$.]+)[`'] not found in [`']?([\w$.]+)[`']/.exec(m))) {
    return {
      kind: "unknown-parameter",
      title: `${r[2]} has no parameter called "${r[1]}"`,
      text: `A value was given for parameter ${r[1]}, in the code or in the compile settings, but ${r[2]} doesn't declare it.`,
      fix: "Check the spelling, and use a name declared with parameter (a localparam can't be changed from outside).",
    };
  }
  if ((r = /^'?([\w$]+)'? has already been declared in this scope|^Module ([\w$]+) was already declared here/.exec(m))) {
    return {
      kind: "duplicate-declaration",
      title: `"${r[1] ?? r[2]}" is declared twice`,
      text: "The same name is declared more than once in the same place. Two files with the same module count as the same place, because the whole project is compiled together.",
      fix: "Rename or remove one of them, or leave one of the files out of the compile.",
    };
  }
  if (d.severity === "sorry") {
    return {
      kind: "unsupported",
      title: "Not supported by this compiler",
      text: "The Semitree RTL Compiler understood this code but doesn't support this feature yet. It is not necessarily a mistake in your code.",
      fix: "Try writing it a simpler way.",
    };
  }
  const syntaxy = /syntax error|Invalid module item|Syntax in assignment|Syntax error in|Invalid module instantiation|Errors in port declarations|Invalid variable list/i.test(m);
  if (syntaxy) {
    // The first message of a group on the same line carries the explanation; the rest point back to it.
    const first = all.find((o) => o.file === d.file && o.line === d.line && o.severity === "error");
    if (first && first !== d) {
      return {
        kind: "invalid-syntax",
        title: "Same problem as above",
        text: "The compiler often prints more than one message for one mistake. This one follows from the message above it.",
        fix: "Fix the first message on this line, then compile again.",
      };
    }
    if (source !== undefined && d.line !== null) {
      const total = source.replace(/\n+$/, "").split("\n").length;
      if (missingEndmodule(source) && d.line >= total) {
        return {
          kind: "missing-endmodule",
          title: "Likely a missing endmodule",
          text: "The compiler reached the end of the file while a module was still open. Every module must finish with endmodule.",
          fix: "Add endmodule on its own line after the module's last statement.",
        };
      }
      const semi = lineMissingSemicolon(source, d.line);
      if (semi) {
        return {
          kind: "missing-semicolon",
          title: `Likely a missing semicolon on line ${semi}`,
          text: `Line ${semi} looks like a statement that doesn't end with ";". The compiler only notices when it reads the next thing, so it reports line ${d.line}.`,
          fix: `Add ";" at the end of line ${semi}.`,
          likelyLine: semi,
        };
      }
      if (missingEndmodule(source)) {
        return {
          kind: "missing-endmodule",
          title: "Likely a missing endmodule",
          text: "This file has more module lines than endmodule lines, so one module is probably not closed. A new module can't start inside another.",
          fix: "Add endmodule at the end of the module before this line.",
        };
      }
    }
    return {
      kind: "invalid-syntax",
      title: "Invalid syntax",
      text: "The compiler couldn't read the code at this point as Verilog. The mistake is on this line or just before it.",
      fix: "Look for a missing or extra ; , ( ) begin/end, or a misspelt keyword, on this line and the line above.",
    };
  }
  return null;
}
