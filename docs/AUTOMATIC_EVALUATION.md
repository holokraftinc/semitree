# Automatic evaluation of Verilog submissions (academic platform, Phase 5)

Students hand in Verilog; a separate worker compiles and simulates it with the teacher's private testbenches in a sandbox; the database
compares, marks and keeps the record. Database: migration 32. Worker: [`grading-worker/`](../grading-worker). Pages: the assignment pages of
[ASSIGNMENTS.md](./ASSIGNMENTS.md), behind the same flag (`NEXT_PUBLIC_ACADEMIC_ENABLED`).

**Nothing is evaluated until a worker is installed** on a machine of yours. GitHub Pages serves files only, and Supabase Edge Functions have
too little memory and CPU time for a simulator and aren't a sandbox for it. Without a worker everything else works: work is handed in,
waits in the queue, and can be marked by hand.

The coding tasks of examinations use the same worker and tests since Phase 7: see [EXAMINATIONS.md](./EXAMINATIONS.md).

## What the engine can do

It is the engine Chip Lab already has, the same files: Icarus Verilog compiled to WebAssembly (`public/chip-lab/iverilog/s20260301-wasm1`),
with Chip Lab's own compile and simulate code (`compile-core.ts`, `simulate-core.ts`).

| | |
|---|---|
| Languages | Verilog-2005, and the part of SystemVerilog listed in [CHIP_LAB_LANGUAGE_SUPPORT.md](./CHIP_LAB_LANGUAGE_SUPPORT.md). **No VHDL.** |
| Simulation | Testbenches with `$display` and the like, plusargs, `$readmemh`/`$readmemb`, file reading and writing inside the testbench's own memory-only folder. No waveform is kept. |
| Not available | Concurrent assertions, covergroups, constraints, `$system`, VPI modules, other simulators. |
| Not used | Synthesis (Yosys) is in Chip Lab but isn't part of grading: there are no marks for area, timing or "is synthesizable". |
| Not graded | Assignments where students write the testbench, and answers in writing. Mark those by hand. |

## How it works

```
student's browser ── hand in ──▶ Supabase (Postgres)                         worker machine
                                  academic_hand_in: who, which assignment,     supervisor (Node, holds the worker's token)
                                  deadline, attempts, own working copy          │ HTTPS out, every 5 s: "next job?"
                                  trigger: one job in evaluation_jobs  ◀────────┤
                                  claim: files, testbenches, limits  ──────────▶│ job on standard input
                                                                                ▼
                                                                               one new container per job: no network, no
                                                                               disk, no secrets ── compile ── simulate
                                  complete: checks the answer, compares   ◀──── what was printed, on standard output
                                  with the expected output, marks, stores       container is gone
```

1. Handing in is unchanged. In the same transaction a trigger adds a job with its own id, if grading is on and the tests are usable.
2. The worker asks for the next job. It gets the submitted files, the private testbenches, the module name, arguments and time limits. It
   does **not** get expected outputs, marks, names of tests, or anything about the student.
3. In a new container: the design is preprocessed, checked and compiled alone. What the compiler says then is only about the student's own
   files. Then it is compiled again with each testbench and simulated.
4. The worker sends back what was printed. The database compares and works out the marks; marks in the worker's answer would be ignored.

No Edge Function is needed: the database functions check the user, course, assignment and ownership, and the worker calls in from outside, so
nothing has to reach the worker.

### Whose fault

| What happened | Recorded as | Marks |
|---|---|---|
| Doesn't compile; wrong module name; uses something that isn't allowed; compiling takes over 20 s or 384 MB | `compile_error`, the student's | 0 |
| Ports don't fit the testbench | `compile_error`. The student is told to compare the ports with the specification, not what the testbench says | 0 |
| Wrong output, time limit, endless loop, too much output or memory in a simulation | `graded`; that test gets nothing (or its part) | the other tests count |
| Container ends by itself, Docker is down, worker disappears, its answer is incomplete | tried again, 3 times in all, then `platform_failure` | **none**; the gradebook isn't touched, a teacher can run it again |
| The teacher's solution doesn't fit the tests | `setup_error`, only when trying the solution | none |

Students are marked only with tests that the teacher's own solution has passed. After a change to the tests new work waits until the solution
has passed them again, and is then evaluated by itself.

### Marks

- **Each test gives its own marks**: marks for compiling plus each test's. Together they may be less than the maximum; the rest is the teacher's.
- **By weight**: the same numbers are weights and share the assignment's maximum.
- A test passes when every line is right (spaces at the end of lines and empty lines at the end don't count), or, for a testbench that checks
  itself, when it prints at least one line starting with `PASS` and none starting with `FAIL`. With "part of the marks", the share of right
  lines counts; lines too many count as wrong.
- The result is a suggestion on the review page, or goes into the gradebook ("provisional" while a part is left for the teacher). **Marks a
  teacher entered are never replaced.** Only the latest version counts. The late penalty is still only shown, as in Phase 4.

### Versions and records

`evaluation_configs` holds frozen copies of testbenches, tests and rules. The testbench version and the scoring version count separately.
`submission_evaluations` has one row per finished job with the versions, results, marks, compiler output, engine version, worker, times and
number of tries. Neither can be changed, or deleted with a submission behind it, not even in the SQL Editor (a trigger refuses). Running again adds a row.

### What students see

Where the evaluation of their version is; if the teacher allows it, whether it compiled and the messages about their own files; and, released
with the marks or at once, the automatic score and the tests the teacher marked as shown (name and result). Never expected or printed output,
testbenches, names of hidden tests, or what went wrong on our side. From the score and the shown tests a student can work out *that* there are others.
None of the tables can be read through the API by anybody; everything goes through functions that check who asks.

## The security boundary

**What is trusted:** the database; the supervisor process; the Linux kernel of the worker machine (with plain Docker) or gVisor.
**What isn't:** submitted files, and everything that comes out of a container.

Layers, from the inside:

1. WebAssembly: compiler and simulator have only their own memory and an in-memory file system.
2. Node's permission model in the runner: reads `/app` only, no writing, no child processes. Each step is a thread that is ended at its time limit.
3. **The container, which is the boundary this relies on**: a new one per job, no network, read-only, nothing mounted, no environment variables of
   the host, user 65532 without capabilities, `no-new-privileges`, Docker's default system-call filter, 1 CPU, 1 GB memory without swap, 64
   processes, no file larger than 0 bytes, no shell in the image, an overall deadline after which it is killed from outside, removed afterwards.
4. gVisor (`SANDBOX_RUNTIME=runsc`): a container shares the kernel with the machine, so a kernel bug could let code out. gVisor puts a second
   kernel in between. **Use it in production.**
5. The machine: only for this, holding nothing but the public key and one worker token.

Apart from the sandbox, `scan.ts` protects the *marks*: design and testbench are one program in Verilog, so a design could print `PASS`, stop the
run, or read the testbench's signals by name. Its printing and stopping is taken out of the compiled program, and file access, plusargs and names that
reach into the testbench are refused, with a reason the student understands.

### Limits of this, plainly

- No sandbox is proof against an unknown bug in Docker, gVisor, V8 or the kernel. Keep the machine patched and apart from everything else.
- The service user is in the `docker` group, which amounts to root **on the worker machine**. That is why it must be a machine of its own.
- **Somebody who takes over the worker machine** can read the testbenches and submissions of jobs while it has the token, and send false printed
  output for them, which means false marks. They can't read the database, names, expected outputs or the gradebook. Switch the worker off
  (below), and run the affected evaluations again.
- A design can learn about the testbench by behaving differently for what its inputs show, and, if results are shown at once, by handing in many
  times. Limit the attempts, or release results with the marks.
- A design can recognise a testbench and answer only what it asks. Vary the inputs; look at the code.
- Names a design may not use are matched by spelling, so a student's own block that happens to be called like one in the testbench is refused when
  something in it is reached with a dot. The message names it. `dut.x` and `tb.x` are the usual ones.
- Submissions are checked for what they do, not for who wrote them. There is no plagiarism check.

## Deploying the worker

Needs: migration 32, and a Linux machine (x86-64 or arm64, 2 CPUs and 4 GB for one or two evaluations at a time) that can make HTTPS requests
outwards. **No port has to be open to it.** An evaluation takes about 2 seconds with two short tests.

1. **Database.** Run `supabase/migrations/20261231003200_automatic_evaluation.sql` in the SQL Editor after migration 31, then
   `supabase/verify/verify_automatic_evaluation.sql`; every row must say OK. Then make the worker's token. It is shown once:

   ```sql
   select private.evaluation_add_worker('lab-1');
   ```

2. **Machine.** A new virtual machine with nothing else on it. Install Docker Engine (docs.docker.com/engine/install) and Node.js 22 (as
   `/usr/bin/node`), and turn on automatic security updates. Allow incoming connections for your own SSH only.

3. **gVisor** (recommended). The tests ran with this release, added to Docker by hand; the installer line is from gVisor itself. Their guide: gvisor.dev/docs/user_guide/install:

   ```bash
   cd "$(mktemp -d)"
   B=https://storage.googleapis.com/gvisor/releases/release/latest/$(uname -m)
   curl -fsSO $B/gvisor.tar.bz2 && curl -fsSO $B/gvisor.tar.bz2.sha512 && sha512sum -c gvisor.tar.bz2.sha512
   sudo mkdir -p /opt/gvisor && sudo tar xjf gvisor.tar.bz2 -C /opt/gvisor
   sudo /opt/gvisor/runsc install          # adds the runtime "runsc" to /etc/docker/daemon.json
   sudo systemctl restart docker
   docker run --rm --runtime runsc hello-world
   ```

4. **Build** the worker, on that machine or any other with this repository. The compiler and simulator are in the repository and go into the image;
   nothing has to be installed or configured for them.

   ```bash
   npm ci
   npm run grading:build                                            # makes grading-worker/dist
   docker build -t semitree-grading-sandbox grading-worker/dist/sandbox
   SANDBOX_RUNTIME=runsc npm run grading:test                       # 64 checks, hostile code included
   ```

   Built elsewhere: `docker save semitree-grading-sandbox | ssh machine docker load`, and copy `supervisor.mjs`.

5. **Install.**

   ```bash
   sudo useradd --system --no-create-home --shell /usr/sbin/nologin semitree-grading
   sudo install -D -m 644 grading-worker/dist/supervisor.mjs /opt/semitree-grading/supervisor.mjs
   sudo install -D -m 644 grading-worker/deploy/worker.env.example /etc/semitree-grading/worker.env
   sudoedit /etc/semitree-grading/worker.env                        # the project's address and publishable key
   sudo install -m 600 /dev/null /etc/semitree-grading/token
   sudoedit /etc/semitree-grading/token                             # the token from step 1
   sudo install -m 644 grading-worker/deploy/semitree-grading.service /etc/systemd/system/
   ```

6. **Check, then start.**

   ```bash
   sudo bash -c 'set -a; . /etc/semitree-grading/worker.env; WORKER_TOKEN_FILE=/etc/semitree-grading/token node /opt/semitree-grading/supervisor.mjs check'
   sudo systemctl enable --now semitree-grading
   journalctl -u semitree-grading -f
   ```

   `check` must say "sandbox works" and "connected". After that, **Automatic grading** on an assignment says that the worker is running.

### Settings and secrets

| Setting | Where | Secret? |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | `worker.env` | No, the website has them too |
| Worker token | `/etc/semitree-grading/token`, root only | **Yes.** The database has only its SHA-256 |
| `SANDBOX_IMAGE`, `SANDBOX_RUNTIME`, `CONCURRENCY`, `POLL_SECONDS`, `DOCKER` | `worker.env` | No |

The worker must never get a service-role or secret key or a database password, and refuses to start with one. **Nothing of this goes into GitHub
Pages, `NEXT_PUBLIC_…` variables or the repository.** The website needs no new variable.

### Running it

- **Health:** the pages say when the worker was last heard of (online: within 2 minutes). In the SQL Editor:
  `select name, enabled, last_seen_at, info from private.evaluation_workers;`
  `select status, count(*), min(created_at) from public.evaluation_jobs group by 1;`
  `select * from public.evaluation_log where event in ('retry', 'lost', 'failed', 'refused') order by id desc limit 50;`
  Nothing sends an alert by itself.
- **The worker's log** has job ids, times and failures, no code, names or tokens.
- **Interruptions:** a job whose worker is silent for 2 minutes is given out again (when a worker next asks, or a teacher opens the page). A job
  can't be held for more than 30 minutes. `systemctl stop` gives the running job back. Before taking jobs, and after any failure, the worker
  tries its sandbox with a job of its own, so a broken Docker doesn't use up the tries of waiting work.
- **More capacity:** raise `CONCURRENCY` (1 CPU and 1 GB each), or install a second worker with its own name and token.
- **New token:** run `evaluation_add_worker` with the same name; the old one stops working. **Switch off:**
  `update private.evaluation_workers set enabled = false where name = 'lab-1';`
- **Updating:** repeat step 4 and copy `supervisor.mjs`, then `systemctl restart semitree-grading`. A new engine version can change what old
  designs print; every record says which version it was made with. Update the pinned base image in `grading-worker/Dockerfile` now and then.
- **Undo:** stop the worker, then `supabase/rollback/20261231003200_automatic_evaluation_rollback.sql` (read its first lines: it deletes the evaluations).

## Tests

| Command | What |
|---|---|
| `npm run db:test` | `supabase/tests/025_automatic_evaluation.sql`: rights, marks, versions, retries, hostile answers of a worker |
| `npm run db:test-academic-upgrade` | the migration on existing data, and its rollback |
| `npm test` | the code checks and the engine, without the container |
| `npm run grading:test` | the real sandbox with Docker: 64 checks. `SANDBOX_RUNTIME=runsc` with gVisor |
| `npm run build:accounts-e2e && npm run e2e:evaluation` | browsers, database and the real worker together, needs Docker |

Not tested, because it needs your infrastructure: the live Supabase project, a real virtual machine with systemd, arm64, and many students at once.
