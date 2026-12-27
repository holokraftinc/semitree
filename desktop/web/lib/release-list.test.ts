import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { releaseList } from "../../release-list.mjs";

const build = (target: string, chip: string, more = {}) => ({ version: "1.0.0-beta.1", build: "7", channel: "beta", chip, target, minimumSystem: "14.0", signed: "Developer ID", notarized: true, installer: { file: `${chip}.dmg`, bytes: 5, sha256: "ab" }, update: { file: `${chip}.app.tar.gz`, signature: `for ${chip}` }, ...more });
const arm = build("darwin-aarch64", "apple-silicon");
const intel = build("darwin-x86_64", "intel");

describe("the list of a release", () => {
  it("names one signed package for each kind of Mac", () => {
    const list = releaseList("https://example.test/v1", "Faster.\n", [arm, intel], new Date(0));
    expect(list.platforms["darwin-x86_64"]).toEqual({ url: "https://example.test/v1/intel.app.tar.gz", signature: "for intel" });
    expect(Object.keys(list.platforms)).toHaveLength(2);
    expect([list.version, list.notes, list.pub_date]).toEqual(["1.0.0-beta.1", "Faster.", "1970-01-01T00:00:00.000Z"]);
  });

  it.each([
    ["a test build", [{ ...arm, channel: "test" }, { ...intel, channel: "test" }], "https://a.test/b"],
    ["one that isn't notarized", [arm, { ...intel, notarized: false }], "https://a.test/b"],
    ["one without a signed package", [arm, { ...intel, update: null }], "https://a.test/b"],
    ["two versions", [arm, { ...intel, version: "1.0.0" }], "https://a.test/b"],
    ["one Mac twice", [arm, arm], "https://a.test/b"],
    ["an address that isn't safe", [arm, intel], "http://a.test/b"],
  ])("refuses %s", (_, builds, base) => expect(() => releaseList(base, "", builds as (typeof arm)[])).toThrow());
});

it("the app has one version, wherever it is written", () => {
  const { version } = JSON.parse(readFileSync("desktop/src-tauri/tauri.conf.json", "utf8"));
  expect(/^version = "(.+)"$/m.exec(readFileSync("desktop/src-tauri/Cargo.toml", "utf8"))![1]).toBe(version);
});

it("only the app for tests may fetch an update without https", () => {
  const updater = (file: string) => JSON.parse(readFileSync(`desktop/src-tauri/${file}`, "utf8")).plugins.updater;
  expect(updater("tauri.conf.json")).toEqual({ pubkey: "", endpoints: [], requireSignedVersion: true });
  expect(updater("tauri.self-test.conf.json")).toEqual({ dangerousInsecureTransportProtocol: true });
  expect(readFileSync("desktop/release.mjs", "utf8")).not.toMatch(/self-test\.conf|dangerous/);
});
