/** Writes the feature table in docs/CHIP_LAB_LANGUAGE_SUPPORT.md from language-support.ts (npm run chip-lab:language-support). */
import { readFileSync, writeFileSync } from "node:fs";
import { LANGUAGE_FEATURES, SUPPORT_LABEL } from "../../src/features/chip-lab/engine/language-support";

const path = "docs/CHIP_LAB_LANGUAGE_SUPPORT.md";
const [START, END] = ["<!-- table:start -->", "<!-- table:end -->"];
const table = [...new Set(LANGUAGE_FEATURES.map((f) => f.group))]
  .map((g) => `## ${g}\n\n| Feature | Support | Note |\n| --- | --- | --- |\n${LANGUAGE_FEATURES.filter((f) => f.group === g).map((f) => `| ${f.name} | ${SUPPORT_LABEL[f.level]} | ${f.note ?? ""} |`).join("\n")}`)
  .join("\n\n");
const doc = readFileSync(path, "utf8");
writeFileSync(path, `${doc.slice(0, doc.indexOf(START) + START.length)}\n\n${table}\n\n${doc.slice(doc.indexOf(END))}`);
