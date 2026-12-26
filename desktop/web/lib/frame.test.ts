import { describe, expect, it } from "vitest";
import { decodeFrame, encodeFrame } from "./frame";

const there = (m: unknown) => decodeFrame(encodeFrame(m).buffer as ArrayBuffer);

describe("messages between a page and an engine", () => {
  it("arrive as they were, arrays included", () => {
    const wave = { type: "result", id: 3, wave: { tracks: [{ times: new Float64Array([0, 1.5, 2 ** 40]), values: new Uint8Array([1, 2, 3]) }], none: null } };
    expect(there(wave)).toEqual(wave);
    expect(there({ text: "é ✓ \u0000", list: [1, [true]] })).toEqual({ text: "é ✓ \u0000", list: [1, [true]] });
  });

  it("send only the part of a buffer that an array shows", () => {
    const part = new Uint8Array([9, 9, 1, 2, 9]).subarray(2, 4);
    expect(encodeFrame({ part }).length).toBeLessThan(60);
    expect(there({ part })).toEqual({ part: new Uint8Array([1, 2]) });
  });

  it("are refused when they point outside themselves", () => {
    const head = new TextEncoder().encode('{"a":{"$bytes":["Uint8Array",0,99]}}');
    const frame = new Uint8Array(4 + head.length);
    new DataView(frame.buffer).setUint32(0, head.length, true);
    frame.set(head, 4);
    expect(() => decodeFrame(frame.buffer)).toThrow(/can't be read/);
    expect(() => encodeFrame({ a: new Int16Array(1) })).toThrow(/Int16Array/);
  });
});
