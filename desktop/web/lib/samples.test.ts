import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildSimulation } from "@/features/chip-lab/sim-studio/build-simulation";
import { nodeSimulator } from "@/features/chip-lab/sim-studio/fixtures/node-engine";
import { runSimulation } from "@/features/chip-lab/sim-studio/run-simulation";
import { defaultSimulation } from "@/features/chip-lab/sim-studio/sim-config";
import { parseConfig } from "@/features/chip-lab/workspace/project-files";

vi.hoisted(() => void (process.env.NEXT_PUBLIC_CHIP_LAB_PLACE = "mac"));

const read = (dir: string) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).map((f) => [relative(dir, f), readFileSync(f, "utf8")]));

const simulator = nodeSimulator();
async function simulate(files: Record<string, string>) {
  const { "chiplab.project.json": settings, ...sources } = files;
  const config = parseConfig(settings);
  const { record, result } = await runSimulation(simulator, { runId: "s", projectId: "s", projectName: "Sample", userId: "local", revision: 0, build: buildSimulation({ files: sources, config }, defaultSimulation(config), simulator) });
  return { state: `${record.state} ${record.functional}${record.state === "completed" ? "" : ` ${record.stateReason}`}`, out: result.stdout };
}

describe("the testers' sample designs", () => {
  it("the FIFO passes", async () => {
    const r = await simulate(read("docs/mac/samples/sync-fifo"));
    expect(r.out).toContain("PASS: 200 values read back in order");
    expect(r.state).toBe("completed passed");
  }, 60_000);

  it("the UART fails as its description says, and the answer given there makes it pass", async () => {
    const files = read("docs/mac/samples/uart");
    const wrong = await simulate(files);
    expect(`${wrong.state} ${wrong.out}`).toMatch(/FAIL: [1-4] of 4 bytes are wrong/);
    expect(wrong.state).toBe("completed failed");
    const [bad, good] = ["`UART_DIV / 2 + `UART_DIV - 1", "`UART_DIV / 2 - 1"];
    expect(files["rtl/uart_rx.sv"]).toContain(bad);
    expect((await simulate({ ...files, "rtl/uart_rx.sv": files["rtl/uart_rx.sv"].replace(bad, good) })).out).toContain("PASS: all four bytes came back");
  }, 60_000);
});
