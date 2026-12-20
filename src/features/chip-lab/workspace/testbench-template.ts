/**
 * A starting testbench for a design module: declares a signal for each port, instantiates the module as `dut`,
 * drives a clock if there is one, and shows the three ways a Chip Lab run can check results (self-check lines,
 * immediate assertions, @expect comments).
 */
import { stripComments } from "../compiler/error-explainer";

export interface PortInfo {
  name: string;
  dir: "input" | "output" | "inout";
  /** Packed range as written, e.g. "[7:0]", or "". */
  range: string;
}

/** ANSI-style ports of `module name (...)`, best effort (non-ANSI headers give an empty list). */
export function modulePorts(text: string, name: string): PortInfo[] {
  const code = stripComments(text);
  const m = new RegExp(`\\bmodule\\s+${name}\\b\\s*(#\\s*\\((?:[^()]|\\([^()]*\\))*\\))?\\s*\\(([\\s\\S]*?)\\)\\s*;`).exec(code);
  if (!m) return [];
  const out: PortInfo[] = [];
  let dir: PortInfo["dir"] | null = null;
  let range = "";
  for (const part of m[2].split(",")) {
    const t = part.trim().replace(/\s+/g, " ");
    const d = /^(input|output|inout)\b\s*(.*)$/.exec(t);
    let rest = t;
    if (d) {
      dir = d[1] as PortInfo["dir"];
      rest = d[2];
      range = /\[[^\]]+\]/.exec(rest)?.[0] ?? "";
    }
    if (!dir) return [];
    const id = /([A-Za-z_][A-Za-z0-9_$]*)\s*(\[[^\]]*\])?\s*$/.exec(rest);
    if (id) out.push({ name: id[1], dir, range });
  }
  return out;
}

/** Parameters of `module name #(...)` with their default values, best effort. */
export function moduleParams(text: string, name: string): { name: string; value: string }[] {
  const code = stripComments(text);
  const m = new RegExp(`\\bmodule\\s+${name}\\b\\s*#\\s*\\(((?:[^()]|\\([^()]*\\))*)\\)`).exec(code);
  if (!m) return [];
  const out: { name: string; value: string }[] = [];
  for (const part of m[1].split(/,(?![^()]*\))/)) {
    const p = /([A-Za-z_][A-Za-z0-9_$]*)\s*=\s*([\s\S]+)$/.exec(part.trim());
    if (p) out.push({ name: p[1], value: p[2].trim().replace(/\s+/g, " ") });
  }
  return out;
}

export function testbenchText(tbName: string, top: string | undefined, topText: string | undefined, sv: boolean): string {
  const ports = top && topText ? modulePorts(topText, top) : [];
  const sig = sv ? "logic" : "reg";
  const wire = sv ? "logic" : "wire";
  const clk = ports.find((p) => p.dir === "input" && /^(clk|clock|i_clk)$/i.test(p.name));
  const rst = ports.find((p) => p.dir === "input" && /^(rst|reset|rst_n|resetn|i_rst)$/i.test(p.name));
  // Port ranges written with the design's parameters (e.g. [N-1:0]) need those names in the testbench too.
  const used = (top && topText ? moduleParams(topText, top) : []).filter((p) => ports.some((q) => new RegExp(`\\b${p.name}\\b`).test(q.range)));
  const params = used.map((p) => `    localparam ${p.name} = ${p.value};`).join("\n");
  const decl = (params ? `${params}\n` : "") + ports.map((p) => `    ${p.dir === "input" ? sig : wire}${p.range ? ` ${p.range}` : ""} ${p.name};`).join("\n");
  const inst = top ? `    ${top} dut (${ports.length ? `\n${ports.map((p) => `        .${p.name}(${p.name})`).join(",\n")}\n    ` : ""});\n` : "    // Instantiate the design here, e.g.  my_design dut (.a(a), .y(y));\n";
  const drive = ports
    .filter((p) => p.dir === "input" && p !== clk)
    .map((p) => `        ${p.name} = ${p === rst ? (/_n$|n$/i.test(p.name) ? "0" : "1") : "0"};`)
    .join("\n");
  const release = rst ? `\n        #20 ${rst.name} = ${/_n$|n$/i.test(rst.name) ? "1" : "0"};` : "";
  const check = sv
    ? `        // Immediate assertion: counted as passed or failed in the run report.\n        // assert (dut_output == expected) else $error("mismatch");\n`
    : "";
  return `\`timescale 1ns/1ps

module ${tbName};
${decl ? `${decl}\n` : ""}
${inst}${clk ? `\n    initial ${clk.name} = 0;\n    always #5 ${clk.name} = ~${clk.name};\n` : ""}
    initial begin
        $dumpfile("wave.vcd");
        $dumpvars(0, ${tbName});
${drive ? `${drive}\n` : ""}${release}
        #10;
${check}        // Self-check lines: $display("PASS: ...") or $display("FAIL: ...").
        // Until this testbench checks something, its result is INCOMPLETE, never PASS.
        $finish;
    end

endmodule
`;
}
