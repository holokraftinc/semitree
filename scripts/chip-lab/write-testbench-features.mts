/** Writes the feature table in docs/CHIP_LAB_TESTBENCH_FEATURES.md from testbench-support.ts (npm run chip-lab:testbench-features). */
import { readFileSync, writeFileSync } from "node:fs";
import { SUPPORT_LABEL } from "../../src/features/chip-lab/engine/language-support";
import { TESTBENCH_FEATURES } from "../../src/features/chip-lab/sim-studio/testbench-support";

const path = "docs/CHIP_LAB_TESTBENCH_FEATURES.md";
const [START, END] = ["<!-- table:start -->", "<!-- table:end -->"];
const table = [...new Set(TESTBENCH_FEATURES.map((f) => f.group))]
  .map((g) => `## ${g}\n\n| Construct | Support | Note |\n| --- | --- | --- |\n${TESTBENCH_FEATURES.filter((f) => f.group === g).map((f) => `| ${f.name} | ${SUPPORT_LABEL[f.level]} | ${f.note ?? ""} |`).join("\n")}`)
  .join("\n\n");
const doc = readFileSync(path, "utf8");
writeFileSync(path, `${doc.slice(0, doc.indexOf(START) + START.length)}\n\n${table}\n\n${doc.slice(doc.indexOf(END))}`);
