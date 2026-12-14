import { describe, expect, it } from "vitest";
import { mainFile, moduleName, nameError, newClientId, starterFiles } from "./designs";

describe("Chip Lab designs", () => {
  it("makes valid module names", () => {
    expect(moduleName("4-bit Counter")).toBe("design_4_bit_counter");
    expect(moduleName("ALU v2!")).toBe("alu_v2");
    expect(moduleName("   ")).toBe("design");
  });
  it("starts a design with an empty module, not a fake working circuit", () => {
    const v = starterFiles("Adder", "verilog");
    expect(v.top).toBe("adder");
    expect(v.files["adder.v"]).toContain("module adder");
    const h = starterFiles("Adder", "vhdl");
    expect(Object.keys(h.files)).toEqual(["adder.vhd"]);
    expect(h.files["adder.vhd"]).toContain("entity adder");
    expect(Object.keys(starterFiles("x", "systemverilog").files)[0]).toMatch(/\.sv$/);
  });
  it("checks names and ids", () => {
    expect(nameError("")).toBeTruthy();
    expect(nameError("x".repeat(121))).toBeTruthy();
    expect(nameError("Counter")).toBeNull();
    expect(newClientId()).toMatch(/^d-[A-Za-z0-9]{1,24}$/);
  });
  it("finds the main file", () => {
    expect(mainFile({ files: { "b.v": "b", "a.v": "a" } })).toEqual({ path: "a.v", text: "a" });
    expect(mainFile({ files: {} })).toBeNull();
  });
});
