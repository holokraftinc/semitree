import { describe, expect, it } from "vitest";
import { fit, pick, readQuery, type Target } from "./quick-open";

const files = ["rtl/alu.sv", "rtl/alu_ctrl.sv", "tb/alu_tb.sv", "rtl/uart/baud_gen.v", "include/defs.svh"].map((name): Target => ({ kind: "file", name, project: "a" }));
const names = (text: string) => pick(files, text).map((t) => t.name);

describe("Quick Open", () => {
  it("reads a line number", () => {
    expect(readQuery(" alu.sv:42 ")).toEqual({ text: "alu.sv", line: 42 });
    expect(readQuery(":7")).toEqual({ text: "", line: 7 });
    expect(readQuery("alu:")).toEqual({ text: "alu", line: null });
    expect(readQuery("alu")).toEqual({ text: "alu", line: null });
  });
  it("finds a file by its name, a part of it, or single letters of its path", () => {
    expect(names("alu")[0]).toBe("rtl/alu.sv");
    expect(names("actrl")[0]).toBe("rtl/alu_ctrl.sv");
    expect(names("uart baud")).toEqual(["rtl/uart/baud_gen.v"]);
    expect(names("BAUD")).toEqual(["rtl/uart/baud_gen.v"]);
    expect(names("xyz")).toEqual([]);
    expect(fit("ula", "alu")).toBeNull();
  });
  it("shows everything before something is typed, the open project's files first", () => {
    const other: Target[] = [{ kind: "project", name: "ALU", project: "b" }, { kind: "recent", name: "rtl/alu.sv", project: "b" }];
    const all = pick([...other, ...files], "");
    expect(all).toHaveLength(7);
    expect(all[0].kind).toBe("file");
    expect(all.at(-1)!.kind).toBe("project");
    expect(pick([...other, ...files], "alu.sv").slice(0, 2).map((t) => t.kind)).toEqual(["file", "recent"]);
  });
});
