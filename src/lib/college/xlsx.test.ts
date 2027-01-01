import { describe, expect, it } from "vitest";
import { readStoredZip } from "@/features/chip-lab/projects/zip";
import { column, makeXlsx, sheetNames } from "./xlsx";

describe("Excel files", () => {
  it("names columns as Excel does", () => {
    expect([1, 26, 27, 52, 53, 702, 703].map(column)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
  });
  it("makes names of sheets Excel accepts", () => {
    expect(sheetNames(["A/B: [x]", "a b   x", "", "x".repeat(40), "x".repeat(40)])).toEqual(["A B   x", "a b   x 2", "Sheet", "x".repeat(31), `${"x".repeat(29)} 2`]);
  });
  it("keeps numbers as numbers and everything else as text, so that nothing is a formula", () => {
    const files = readStoredZip(makeXlsx([{ name: "T", heading: 1, rows: [["Name", "Marks"], ["=1+1 <b>&\"", 7.5], [null, "8 (pending)"]] }]));
    const sheet = files.find((f) => f.name === "xl/worksheets/sheet1.xml")!.text;
    expect(sheet).toContain('<c r="B2"><v>7.5</v></c>');
    expect(sheet).toContain("=1+1 &lt;b&gt;&amp;&quot;</t>");
    expect(sheet).toContain('<c r="B3" t="inlineStr">');
    expect(sheet).not.toMatch(/<f>|r="A3"/);
  });
});
