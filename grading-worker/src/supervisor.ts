/**
 * The worker's service: asks Supabase for the next evaluation, runs it in a fresh sandbox (sandbox.ts), and sends back what was printed.
 * It only makes HTTPS requests outwards; nothing connects to it. It never compiles or runs submitted code in its own process.
 *
 *   node supervisor.mjs          run (what the systemd unit does)
 *   node supervisor.mjs check    try the sandbox and the connection once, and say what is wrong
 *
 * Settings (environment): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY (the public one, as on the website), and the worker's own token in the file
 * named by WORKER_TOKEN_FILE (or in WORKER_TOKEN). Optional: SANDBOX_IMAGE, SANDBOX_RUNTIME (runsc for gVisor), CONCURRENCY (1 to 8),
 * POLL_SECONDS, DOCKER. It must not be given a service-role key or a database password, and stops if it is given one.
 */
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { COMPILER, type Job } from "./evaluate";
import { SandboxFailure, removeLeftovers, runInSandbox, selfTest, type SandboxOptions } from "./sandbox";

const env = process.env;
const log = (event: string, more: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...more }));
const number = (v: string | undefined, d: number, min: number, max: number) => Math.min(max, Math.max(min, Number(v) || d));

function settings() {
  const url = (env.SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_PUBLISHABLE_KEY ?? "";
  const token = (env.WORKER_TOKEN_FILE ? readFileSync(env.WORKER_TOKEN_FILE, "utf8") : (env.WORKER_TOKEN ?? "")).trim();
  const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
  if (!/^https:\/\/[^/]+$/.test(url) && !local) throw new Error("SUPABASE_URL must be the project's address, like https://abc.supabase.co.");
  if (!key) throw new Error("SUPABASE_PUBLISHABLE_KEY is missing.");
  if (!/^sgw_[0-9a-f]{64}$/.test(token)) throw new Error("The worker's token is missing. Make one in the SQL Editor: select private.evaluation_add_worker('lab-1');");
  const role = key.startsWith("eyJ") ? (JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString("utf8") || "{}") as { role?: string }).role : key.startsWith("sb_secret_") ? "secret" : "anon";
  if (role !== "anon" || Object.keys(env).some((k) => /SERVICE_ROLE|DATABASE_URL|POSTGRES_PASSWORD|PGPASSWORD|SUPABASE_SECRET/.test(k))) throw new Error("This worker must not have a service-role or secret key, or a database password. Give it the publishable key only.");
  return { url, key, token, poll: number(env.POLL_SECONDS, 5, 1, 300) * 1000, concurrency: Math.floor(number(env.CONCURRENCY, 1, 1, 8)) };
}

interface Claimed extends Job {
  job: string;
  lease: string;
}

class Refusal extends Error {}

async function main() {
  const s = settings();
  const sandbox: SandboxOptions = { docker: env.DOCKER || "docker", image: env.SANDBOX_IMAGE || "semitree-grading-sandbox", runtime: env.SANDBOX_RUNTIME ?? "", owner: hostname() };
  const isolation = `docker/${sandbox.runtime || "runc"}`;
  const info = { compiler: COMPILER, sandbox: isolation, concurrency: s.concurrency };

  /** One call to the database. Connection trouble and 5xx are tried again; a refusal isn't. */
  async function call<T>(fn: string, args: Record<string, unknown>, tries = 5): Promise<T> {
    for (let n = 1; ; n++) {
      try {
        const r = await fetch(`${s.url}/rest/v1/rpc/evaluation_worker_${fn}`, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
          headers: { apikey: s.key, "content-type": "application/json" }, body: JSON.stringify({ p_token: s.token, ...args }),
        });
        const text = await r.text();
        if (r.ok) return (text ? JSON.parse(text) : null) as T;
        const e = `${fn}: HTTP ${r.status} ${text.slice(0, 300)}`;
        if (r.status < 500 && r.status !== 429 && r.status !== 408) throw new Refusal(e);
        throw new Error(e);
      } catch (e) {
        if (e instanceof Refusal || n >= tries) throw e;
        await sleep(Math.min(30_000, 1000 * 2 ** n) * (0.5 + Math.random() / 2));
      }
    }
  }

  if (process.argv[2] === "check") {
    await selfTest(sandbox);
    log("sandbox works", { isolation });
    await call("heartbeat", { p_info: info }, 1);
    log("connected", { url: s.url });
    return;
  }

  const stop = new AbortController();
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => stop.abort());
  const pause = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => {});

  // No job is taken until the sandbox has shown that it works, and again after any failure of it: an outage here doesn't use up the
  // tries of the jobs that are waiting. Shared by all loops.
  let sound = false;
  let testing: Promise<void> | null = null;
  const ready = async () => {
    while (!sound && !stop.signal.aborted) {
      testing ??= selfTest(sandbox).then(
        () => {
          sound = true;
          log("sandbox works", { isolation });
        },
        async (e: Error) => {
          log("sandbox broken", { why: e.message });
          await pause(30_000);
        },
      ).finally(() => (testing = null));
      await testing;
    }
  };

  async function work(j: Claimed) {
    const started = Date.now();
    const lost = new AbortController();
    const beat = setInterval(() => {
      call<boolean>("heartbeat", { p_job: j.job, p_lease: j.lease, p_info: info }, 1).then((mine) => {
        if (!mine) lost.abort();
      }, (e: Error) => log("heartbeat failed", { why: e.message }));
    }, 30_000);
    try {
      const { job, lease, ...rest } = j;
      let result: Record<string, unknown>;
      try {
        result = await runInSandbox(sandbox, rest, AbortSignal.any([stop.signal, lost.signal]));
      } catch (e) {
        if (!(e instanceof SandboxFailure)) throw e;
        if (!stop.signal.aborted && !lost.signal.aborted) sound = false;
        log("job failed", { job, why: e.message });
        if (!lost.signal.aborted) await call("fail", { p_job: job, p_lease: lease, p_why: e.message });
        return;
      }
      const taken = await call<boolean>("complete", { p_job: job, p_lease: lease, p_result: { ...result, sandbox: isolation } });
      log(taken ? "job done" : "job was given to another worker", { job, ms: Date.now() - started });
    } finally {
      clearInterval(beat);
    }
  }

  async function loop() {
    while (!stop.signal.aborted) {
      await ready();
      if (stop.signal.aborted) break;
      try {
        const j = await call<Claimed | null>("claim", { p_info: info }, 1);
        if (j) await work(j);
        else await pause(s.poll * (0.8 + Math.random() * 0.4));
      } catch (e) {
        // Whatever it was, the database gives the job out again when the lease ends.
        log(e instanceof Refusal ? "refused" : "trouble", { why: (e as Error).message });
        await pause(e instanceof Refusal ? 60_000 : 15_000);
      }
    }
  }

  log("started", { ...info, url: s.url, leftovers: await removeLeftovers(sandbox).catch((e: Error) => e.message) });
  await Promise.all(Array.from({ length: s.concurrency }, loop));
  log("stopped");
}

main().then(
  () => process.exit(0),
  (e: Error) => {
    log("stopped", { why: e.message });
    process.exit(1);
  },
);
