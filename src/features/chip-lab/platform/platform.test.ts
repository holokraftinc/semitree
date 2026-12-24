import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("words for where work is kept", () => {
  it("are the account's on the website, with its keys", async () => {
    const { place, keys } = await import("./words");
    expect(place.home).toBe("your account");
    expect(place.offline).toBe(false);
    expect(keys("Save (Ctrl+S)")).toBe("Save (Ctrl+S)");
  });

  it("are the Mac's in the app, with its keys, and never mention the account or a browser", async () => {
    vi.stubEnv("NEXT_PUBLIC_CHIP_LAB_PLACE", "mac");
    const { place, keys } = await import("./words");
    expect(place.home).toBe("this Mac");
    expect(Object.values(place).join(" ")).not.toMatch(/account|browser|connection/);
    expect(["Ctrl+Shift+F", "Ctrl+Space", "Shift+Alt+F"].map(keys)).toEqual(["⇧⌘F", "Ctrl+Space", "⇧⌥F"]);
  });
});

describe("workspace commands", () => {
  it("say whether an open project took them", async () => {
    vi.stubGlobal("window", new EventTarget());
    const { onWorkspaceCommand, sendWorkspaceCommand } = await import("./device");
    expect(sendWorkspaceCommand("save")).toBe(false);
    const got: string[] = [];
    const stop = onWorkspaceCommand((c) => c !== "export" && !!got.push(c));
    expect([sendWorkspaceCommand("save"), sendWorkspaceCommand("export")]).toEqual([true, false]);
    stop();
    expect(sendWorkspaceCommand("save")).toBe(false);
    expect(got).toEqual(["save"]);
    vi.unstubAllGlobals();
  });
});
