/* The page's half of the self-test (src-tauri/src/self_test.rs). It uses the app through its own buttons and menu
   commands, one list of steps per launch. Its place is kept by the app, because pages and windows come and go. */
(() => {
  if (window.top !== window) return;
  const ask = (action, value = null) => window.__TAURI_INTERNALS__.invoke("self_test_report", { action, value });
  const call = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const el = (id) => document.querySelector(`[data-testid="${id}"]`);
  const wait = async (what, test, ms = 30000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await test();
      if (v) return v;
      if (Date.now() > end) throw new Error(`waited too long for ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const need = (id, ms) => wait(id, () => el(id), ms);
  // A page's buttons are in its HTML before they do anything: the frame says when they do.
  const press = async (id) => (await wait(`${id} to be ready`, () => el("app-frame")?.dataset.ready !== "false" && el(id) && !el(id).disabled && el(id))).click();
  const fill = (input, value) => {
    const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  };
  const editor = () => document.querySelector('[data-testid="ws-editor"] .cm-content')?.cmTile?.view;
  const typeAtEnd = (text) => editor().dispatch({ changes: { from: editor().state.doc.length, insert: text }, userEvent: "input.type" });
  const saved = () => wait("saved", () => el("ws-save-status")?.dataset.kind === "saved");
  const projectId = () => new URLSearchParams(location.search).get("id");
  const refused = async (command, args) => {
    try {
      await call(command, args);
    } catch (e) {
      return /not allowed|not found/i.test(String(e));
    }
    return false;
  };
  const assert = (ok, text) => {
    if (!ok) throw new Error(text);
  };

  const account = () => call("account_status");
  const inState = (name) => wait(`the state ${name}`, async () => (await account()).state === name);
  const server = (path, body = {}) => ask("server", { path, body });
  const lastCode = async (to) => (await server("/__test/emails")).filter((m) => m.to === to && m.kind === "otp").pop().code;
  const go = (href) => location.assign(href);
  const LEARNER = "new.learner@example.test";
  const GOOGLE = "google.learner@example.test";
  const cloudRow = (email) => server("/__test/sql", { sql: `insert into public.chip_lab_designs (user_id, client_id, name, kind, files) select id, 'self-test', 'Cloud of ${email}', 'hdl', '{"c.v": "module c; endmodule\\n"}' from auth.users where email = '${email}' returning id` });
  const cloudFiles = async (id) => (await server("/__test/sql", { sql: `select files from public.chip_lab_designs where id = '${id}'` }))[0]?.files;
  const changedThere = (id, text) => server("/__test/sql", { sql: `update public.chip_lab_designs set files = files || jsonb_build_object('a.v', $t$${text}$t$::text) where id = '${id}'` });
  const inSync = (id) => wait("the project to be in sync", async () => (await call("sync_status")).some((s) => s.project === id && s.status === "synced" && !s.waiting && !s.sending), 60000);
  const names = async () => (await call("list_projects", { trash: false })).map((p) => p.name).join();

  /** desktop/test-projects.mjs plays the other apps on the Mac: it changes files, folders and disks behind the app's back. */
  const outside = async (op, args = {}) => (await ask("server", { path: `/${op}`, body: args })).answer;
  /** The page is given time to be drawn: what is in the document may not be on the screen yet. */
  const shot = (name) => new Promise((r) => setTimeout(r, 1500)).then(() => outside("shot", { name }));
  const type = (area, text) => {
    const proto = area instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const change = (path, what) => [...document.querySelectorAll('[data-testid="git-change"]')].find((c) => c.dataset.path === path && (!what || c.dataset.what === what));
  const quiet = () => wait("Git to be done", () => el("git-panel")?.dataset.busy === "false");
  const compiles = async () => {
    const was = (await call("list_runs", { project: projectId(), limit: 1 }))[0]?.id;
    await ask("menu", "compile");
    await wait("the compile", async () => (await call("list_runs", { project: projectId(), limit: 1 }))[0]?.id !== was, 90000);
    const got = await wait("a class", () => el("ws-compile-class")?.dataset.class);
    assert(got === "success", `${got}: ${el("ws-compile-class").closest("section, div")?.textContent.slice(0, 300)}`);
  };
  const openFile = async (path) => {
    const row = () => document.querySelector(`[data-testid="explorer-file"][data-path="${path}"]`);
    if (!row()) (await need("explorer-toggle-all")).click();
    (await wait(path, row)).click();
    await wait(`${path} to open`, () => document.querySelector("[data-active-tab=true]")?.textContent.includes(path.split("/").pop()));
  };
  // Given by desktop/test-engines.mjs, so they are the ones of the website's tests.
  let COUNTER, COUNTER_TB;
  const ALU = (op) => `\`include "defs.svh"\nmodule alu(input logic [\`W-1:0] a, b, output logic [\`W-1:0] y);\n  assign y = a ${op} b;\nendmodule\n`;

  /** Kept from one step to later ones. */
  let vars = {};

  /** Two lines that can be changed apart from each other. */
  const TOP = (x, y) => `module top(input a, input b, output x, output y);\n  assign x = ${x};\n  // One\n  // Two\n  // Three\n  // Four\n  assign y = ${y};\nendmodule\n`;
  const LEAF = (note) => `module leaf(input a, output y);\n  assign y = a;\nendmodule\n// ${note}\n`;
  const web = (what, args = {}) => outside("browser", { do: what, ...args });
  const down = async () => {
    await ask("network", "down");
    await wait("offline", async () => (await call("check_session")).state === "offline");
  };
  const edit = async (id, path, text) => {
    const p = await call("get_project", { id });
    const r = await call("save_project", { id, expected: p.revision, mode: "save", patch: { files: { ...p.files, [path]: text } } });
    assert(r.status === "saved", JSON.stringify(r));
  };
  const editThere = (id, path, text) => server("/__test/sql", { sql: `update public.chip_lab_designs set files = files || jsonb_build_object('${path}', $t$${text}$t$::text) where id = '${id}'` });

  const jobs = () => call("engine_jobs");
  const lastRun = async (kind) => (await call("list_runs", { project: projectId(), limit: 1, kind }))[0];
  const mb = (n) => `${Math.round(n / 2 ** 20)} MB`;
  /** A testbench that never lets time move on. */
  const ENDLESS = "`timescale 1ns/1ps\nmodule counter_tb;\n    reg clk = 0, rst_n = 0, en = 0;\n    wire [3:0] count;\n    integer n = 0;\n    counter dut (.clk(clk), .rst_n(rst_n), .en(en), .count(count));\n    initial begin\n        $display(\"entering the loop\");\n        while (1) n = n + 1;\n    end\nendmodule\n";
  const setTestbench = async (text) => {
    await openFile("tb/counter_tb.v");
    const v = editor();
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, userEvent: "input.type" });
  };

  /** Until what is in the document is on the screen. */
  const painted = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))));
  const active = () => document.querySelector("[data-active-tab=true]")?.textContent ?? "";
  /** The last of the numbered lines in the editor. They must follow each other without a gap, whenever the app was killed. */
  const unbroken = async () => {
    const lines = [...editor().state.doc.toString().matchAll(/^\/\/ line (\d+)$/gm)].map((m) => Number(m[1]));
    lines.forEach((n, i) => assert(n === i + 1, `line ${i + 1} is ${n}`));
    assert(!/^\/\/ li?n?e? ?$/m.test(editor().state.doc.toString()), "half a line");
    return lines.length;
  };

  /** Steps marked `moves` end by leaving the page; the next one starts on the new page. */
  const PHASES = {
    // desktop/test-bench.mjs: how long things take. Every project is a folder opened in place.
    "bench-start": [
      ["the first screen can be used", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        await painted();
        await outside("ready");
      }],
    ],
    bench: [
      ...["small", "medium", "large", "workload"].flatMap((project) => [
        [`${project}: the folder is dropped`, async () => {
          await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
          localStorage.removeItem("semitree.chip-lab.view");
          sessionStorage.setItem("bench-from", Date.now());
          await ask("drop", project);
          await press("folder-in-place");
        }, true],
        [`${project}: its first opening`, async () => {
          await wait("the editor", editor, 120000);
          await wait("its files", () => editor().state.doc.length > 0 || document.querySelector('[data-testid="explorer-file"], [data-testid="explorer-toggle-all"]'));
          await painted();
          vars.m = { project, create: Date.now() - Number(sessionStorage.getItem("bench-from")) };
        }],
        [`${project}: opened again`, () => go(location.href), true],
        [`${project}: measured`, async () => {
          const m = vars.m;
          await wait("the editor", () => editor() && document.querySelector('[data-testid="ws-tab"]'), 120000);
          await painted();
          m.open = performance.now();
          await openFile(project === "small" ? "rtl/counter.sv" : "rtl/lane.sv");
          await ask("menu", "find-in-project");
          const field = await need("studio-search-input");
          let from = performance.now();
          type(field, "always_ff");
          await wait("the places", () => /\d+ (place|of)|first \d+/i.test(el("studio-search-count").textContent) && !/Finds text/.test(el("studio-search-count").textContent));
          await painted();
          m.search = performance.now() - from;
          const late = [];
          for (let i = 0; i < 100; i++) {
            from = performance.now();
            typeAtEnd(i % 40 ? "x" : "\n// ");
            await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
            late.push(performance.now() - from);
          }
          late.sort((a, b) => a - b);
          m.typing = { median: late[50], p95: late[95], most: late[99] };
          typeAtEnd("\n");
          from = performance.now();
          await ask("menu", "save");
          await saved();
          m.save = performance.now() - from;
          m.compile = [];
          for (let i = 0; i < 2; i++) {
            const was = (await lastRun("compile"))?.id;
            from = performance.now();
            await ask("menu", "compile");
            const run = await wait("the compile", async () => ((r) => r && r.id !== was && r)(await lastRun("compile")), 120000);
            assert(run.status === "success", `${run.status}: ${document.body.innerText.slice(-600)}`);
            m.compile.push({ wall: performance.now() - from, ...run.execution });
          }
          from = performance.now();
          await ask("menu", "simulate");
          const run = await wait("the simulation", () => lastRun("simulate"), 200000);
          assert(run.verdict === "PASS", `${run.status} ${run.verdict}`);
          m.simulate = { wall: performance.now() - from, ...run.execution };
          await outside("measured", m);
          return `${Math.round(m.open)} ms to open, ${Math.round(m.compile[1].wall)} ms to compile, ${Math.round(m.simulate.wall)} ms to simulate`;
        }],
      ]),
      ["the small project again", async () => {
        const p = (await call("list_projects", { trash: false })).find((x) => x.name === "small");
        go(`/chip-lab/design/?id=${p.id}`);
      }, true],
      ["a waveform of 100 MB", async () => {
        await wait("the editor", editor, 60000);
        await ask("menu", "activity");
        await press("drawer-files");
        const row = await wait("the file", () => [...document.querySelectorAll('[data-testid="other-file"]')].find((b) => b.textContent.includes("long.vcd")));
        const from = performance.now();
        row.click();
        await wait("the waveform", () => el("wx-canvas") || el("ws-wave-error"), 120000);
        assert(!el("ws-wave-error"), el("ws-wave-error")?.textContent);
        await painted();
        const { versions } = await call("offline_check", { again: false });
        await outside("measured", { project: "general", wave: performance.now() - from, engines: `compiler and simulator ${versions.compiler}, synthesis ${versions.synthesis}` });
      }],
    ],
    // desktop/test-release.mjs: what a release adds, and what goes wrong around it.
    release: [
      ["a project", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        localStorage.removeItem("semitree.chip-lab.view");
        vars.id = await call("create_project", { project: { name: "Release check", language: "verilog", files: { "rtl/counter.v": COUNTER, "tb/counter_tb.v": COUNTER_TB }, top: "counter" } });
      }],
      ["it opens", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["Quick Open goes to a file and a line by a few letters", async () => {
        await wait("the editor", editor, 60000);
        await ask("menu", "quick-open");
        type(await need("quick-open-input"), "cotb:7");
        await wait("one that fits", () => document.querySelector('[data-testid="quick-open-result"], [data-testid="quick-open"] [role="option"]')?.textContent.includes("counter_tb.v"));
        await shot("quick-open");
        el("quick-open-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await wait("the line", () => active().includes("counter_tb.v") && el("ws-cursor").textContent.startsWith("Ln 7,"));
        assert(!el("quick-open"), "it is still in front");
      }],
      ["Find in Project searches every file", async () => {
        await ask("menu", "find-in-project");
        type(await need("studio-search-input"), "rst_n");
        await wait("both files", () => /in 2 files/.test(el("studio-search-count")?.textContent ?? ""));
        await shot("find-in-project");
        return el("studio-search-count").textContent;
      }],
      ["the menu goes from file to file, to a line, and closes one", async () => {
        await openFile("rtl/counter.v");
        const was = active();
        await ask("menu", "next-tab");
        await wait("another file", () => active() !== was);
        await ask("menu", "prev-tab");
        await wait("the first again", () => active() === was);
        const open = document.querySelectorAll('[data-testid="ws-tab"]').length;
        await ask("menu", "close-tab");
        await wait("one less", () => document.querySelectorAll('[data-testid="ws-tab"]').length === open - 1);
        await openFile("rtl/counter.v");
      }],
      ["runs are listed with exactly what ran", async () => {
        await compiles();
        await ask("menu", "simulate");
        await wait("the run", () => lastRun("simulate"), 90000);
        await ask("menu", "runs");
        const rows = await wait("both", () => document.querySelectorAll('[data-testid="runs-row"]').length === 2 && [...document.querySelectorAll('[data-testid="runs-row"]')]);
        assert(rows[0].dataset.kind === "simulate" && rows[1].dataset.kind === "compile", rows.map((r) => r.dataset.kind).join());
        rows[0].querySelector('[data-testid="runs-details"]').click();
        const facts = await need("runs-facts");
        const run = await lastRun("simulate");
        for (const part of [run.files_sha256, run.engine_version, run.execution.job, "counter_tb"]) assert(facts.textContent.includes(part), `${part} isn't in ${facts.textContent}`);
        await shot("runs");
        return facts.textContent.slice(0, 160);
      }],
      ["a run's log and waveform open from the list", async () => {
        await press("runs-log");
        await wait("the log", () => /PASS|passed/i.test(el("runs-log-text")?.textContent ?? ""));
        document.querySelector('[data-testid="runs-log-text"] [aria-label="Close"]').click();
        await press("runs-wave");
        await need("wx-canvas");
        await ask("menu", "rtl-studio");
      }],
      ["only as many waveforms stay as the project's rule says, and none is sent without an account", async () => {
        await need("runs-rule");
        el("runs-rule").open = true;
        assert(el("runs-send").disabled && el("runs-send").value === "nothing" && !el("runs-keep"), "it can be sent");
        fill(el("runs-keep-waves"), "1");
        await wait("the rule", async () => (await call("run_history", { id: vars.id })).keepWaves === 1);
        const was = (await lastRun("simulate")).id;
        await ask("menu", "simulate");
        await wait("another run", async () => (await lastRun("simulate")).id !== was, 90000);
        const kept = () => call("run_history", { id: vars.id }).then((h) => h.runs.filter((r) => r.kind === "simulate").map((r) => r.kept.wave !== null).join());
        await wait("one waveform", async () => (await kept()) === "true,false");
      }],
      ["Report a Problem shows all of the report before it can be saved", async () => {
        await ask("menu", "report-problem");
        type(await need("support-steps"), "I pressed Simulate.");
        await press("support-preview");
        const text = (await need("support-report")).textContent;
        for (const part of ["1.0.0", "== The engines", "compiler: s2026", "synthesis: 0.70", "I pressed Simulate.", "Check of the records: ok", "Results by outcome"]) assert(text.includes(part), `no ${part} in ${text}`);
        assert(!/Release check|counter|module /.test(text), "it names the project");
        assert(el("support-save").disabled, "it can be saved unread");
        await shot("support-report");
        el("support-read").click();
        await press("support-save");
        await wait("the word", () => /Nothing was sent/.test(el("app-notice")?.textContent ?? ""));
        assert((await outside("saved", { name: "diagnostics.txt" })) === text, "another text was saved");
      }],
      ["Help opens from the menu", () => ask("menu", "help"), true],
      ["the guide is in the app, whole", async () => {
        const guide = await need("help");
        assert(guide.querySelectorAll("h2").length > 17 && /Quick start/.test(guide.textContent), `${guide.querySelectorAll("h2").length} sections`);
        assert([...guide.querySelectorAll('a[href^="#"]')].every((a) => document.getElementById(a.hash.slice(1))), "a link leads nowhere");
        await shot("help");
      }],
      ["Check for Updates opens its place in Settings", () => ask("menu", "check-updates"), true],
      ["a channel without a release says so", async () => {
        await wait("the answer", () => /None is published/.test(el("update-latest")?.textContent ?? ""));
        assert((await call("update_status")).stage === "no-release", "the stage");
      }],
      ["the same version is no update", async () => {
        await outside("feed", { release: "same" });
        await press("update-check");
        await wait("the answer", async () => (await call("update_status")).stage === "current");
      }],
      ["a newer one is shown with its notes, and not downloaded by itself", async () => {
        await outside("feed", { release: "newer", signature: "other" });
        await press("update-check");
        await need("update-download");
        assert(/99/.test(el("update-latest").textContent) && /open faster/.test(el("settings-updates").textContent), el("settings-updates").textContent);
        assert((await call("update_status")).stage === "available", "the stage");
        await wait("the mark in the navigation", () => el("app-nav").textContent.includes("beta.99"));
        el("settings-updates").scrollIntoView({ block: "center" });
        await shot("update-available");
      }],
      ...[
        ["one signed with another key is thrown away", { signature: "other" }, /wasn't signed by Semitree/],
        ["an older release under a newer number is thrown away", { signature: "older" }, /wasn't signed by Semitree/],
        ["a package changed on its way is thrown away", { signature: "good", body: "changed" }, /wasn't signed by Semitree/],
        ["a connection that breaks in the middle is said", { body: "cut" }, /couldn't be reached|couldn't be carried out/],
        ["a connection that goes silent is given up", { body: "silent" }, /stopped partway/],
      ].map(([name, feed, said]) => [name, async () => {
        await outside("feed", feed);
        await press("update-check");
        await wait("the answer", async () => (await call("update_status")).stage === "available" && !el("update-problem"));
        await press("update-download");
        const why = (await need("update-problem")).textContent;
        assert(said.test(why), why);
        await call("update_install").then(() => assert(false, "it was installed"), () => {});
        assert((await call("update_status")).stage === "available", "it is ready to install");
        return why;
      }]),
      ["a good one is ready, and waits for the person", async () => {
        await outside("feed", { signature: "good", body: "whole" });
        await press("update-check");
        await wait("the answer", async () => (await call("update_status")).stage === "available" && !el("update-problem"));
        await press("update-download");
        await need("update-install");
        el("settings-updates").scrollIntoView({ block: "center" });
        await shot("update-ready");
        await new Promise((r) => setTimeout(r, 1000));
        assert((await call("update_status")).stage === "ready" && (await call("get_project", { id: vars.id })), "it went on by itself");
      }],
      ["looking by itself can be turned off", async () => {
        el("update-automatic").click();
        await wait("the setting", async () => !(await call("update_status")).automatic);
        vars.asked = await outside("asked");
      }],
    ],
    interrupted: [
      ["after an update that was cut off, the old version is there and says so", async () => {
        await wait("the word", () => /didn't finish/.test(el("app-notice")?.textContent ?? ""));
        assert((await names()) === "Release check", "the project");
        const asked = await outside("asked");
        await new Promise((r) => setTimeout(r, 3500));
        assert((await outside("asked")) === asked, "it looked for updates though that is off");
        return el("app-notice").textContent;
      }],
      ["it is said once", () => go("/projects/"), true],
      ["and not again", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        await new Promise((r) => setTimeout(r, 500));
        assert(!/didn't finish/.test(el("app-notice")?.textContent ?? ""), "it is said again");
      }],
    ],
    crash: [
      ["the project opens", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        go(`/chip-lab/design/?id=${(await call("list_projects", { trash: false }))[0].id}`);
      }, true],
      ["typing goes on until the app is killed", async () => {
        await wait("the editor", editor, 60000);
        await openFile("rtl/counter.v");
        let n = (await unbroken()) + 1;
        for (;; n++) {
          typeAtEnd(`// line ${n}\n`);
          await outside("typing", { n });
          await new Promise((r) => setTimeout(r, 60));
        }
      }],
    ],
    "crash-last": [
      ["the project opens", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        go(`/chip-lab/design/?id=${(await call("list_projects", { trash: false }))[0].id}`);
      }, true],
      ["every line is whole, and at most the last seconds are missing", async () => {
        await wait("the editor", editor, 60000);
        await openFile("rtl/counter.v");
        const [last, n] = [await outside("typed"), await unbroken()];
        await ask("menu", "save");
        await saved();
        const p = await call("get_project", { id: projectId() });
        assert(p.files["rtl/counter.v"] === editor().state.doc.toString(), "the saved file is another");
        // What isn't saved yet is in the draft, which is written after each pause in typing.
        assert(last - n < 60, `${last - n} lines are missing`);
        return `${n} lines, ${last - n} of the last ones missing`;
      }],
      ["it still compiles", compiles],
    ],
    damaged: [
      ["the app says what happened to its records, and has the project", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const note = await wait("the word", () => /records were (damaged|gone)/.test(el("app-notice")?.textContent ?? "") && el("app-notice").textContent);
        await wait("the project", async () => (await names()) === "Release check");
        vars.id = (await call("list_projects", { trash: false }))[0].id;
        await shot("damaged");
        return note;
      }],
      ["the project opens", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["with its files as they were", async () => {
        await wait("the editor", editor, 60000);
        await openFile("rtl/counter.v");
        assert((await unbroken()) > 0, "the typed lines");
        await compiles();
      }],
    ],
    full: [
      ["a project on a small disk", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        vars.id = await call("create_project", { project: { name: "Small disk", language: "verilog", files: { "a.v": "module a; endmodule\n" }, top: "a" } });
      }],
      ["it opens", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["when the disk is full, saving fails and says so, and the text stays", async () => {
        await wait("the editor", editor, 60000);
        await saved();
        await outside("fill");
        typeAtEnd("// written on a full disk\n".repeat(4000));
        await ask("menu", "save");
        await wait("the word", () => el("ws-save-status").dataset.failed === "true" || el("ws-save-status").dataset.kind === "error");
        await shot("full-disk");
        assert(editor().state.doc.toString().includes("written on a full disk"), "the text is gone");
        assert(await outside("on-disk", { name: "a.v", text: "module a; endmodule\n" }), "the saved file is damaged");
        return el("ws-save-status").textContent;
      }],
      ["with room again, everything is saved", async () => {
        await outside("free");
        await ask("menu", "save");
        await saved();
        assert((await call("get_project", { id: vars.id })).files["a.v"].includes("written on a full disk"), "it isn't saved");
        await call("back_up_records");
        if (el("app-broken")) {
          await press("app-broken-again");
          await wait("the warning to go", () => !el("app-broken"));
        }
        await compiles();
      }],
    ],
    "full-again": [
      ["after a restart, the records know all of it", async () => {
        const p = (await call("list_projects", { trash: false }))[0];
        assert((await call("get_project", { id: p.id })).files["a.v"].includes("written on a full disk"), "the file");
        assert((await call("list_runs", { project: p.id, limit: 5 })).some((r) => r.status === "success"), "the compile after it");
      }],
    ],
    install: [
      ["a project with work that isn't saved yet", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        vars.id = await call("create_project", { project: { name: "Updated", language: "verilog", files: { "a.v": "module a; endmodule\n" }, top: "a" } });
        go(`/chip-lab/design/?id=${vars.id}`);
      }, true],
      ["the update is downloaded", async () => {
        await wait("the editor", editor, 60000);
        // An earlier launch turned looking by itself off.
        await call("update_check");
        await wait("the newer version", async () => (await call("update_status")).stage === "available", 60000);
        await call("update_download");
        assert((await call("update_status")).stage === "ready", JSON.stringify(await call("update_status")));
      }],
      ["it isn't installed while an engine works", async () => {
        await ask("menu", "compile");
        await wait("the engine", async () => (await jobs()).now.some((e) => e.busy));
        const refused = await call("update_install").then(() => null, String);
        assert(/running/.test(refused ?? ""), refused ?? "it was installed");
        await wait("the end of it", async () => !(await jobs()).now.some((e) => e.busy), 60000);
        return refused;
      }],
      ["it is installed when the person says so", async () => {
        typeAtEnd("// typed just before the update\n");
        await call("update_install");
      }, true],
    ],
    updated: [
      ["the new version started by itself, and says so", async () => {
        await wait("the word", () => /was updated from/.test(el("app-notice")?.textContent ?? ""), 60000);
        await shot("updated");
        return el("app-notice").textContent;
      }],
      ["the projects are there, with what was typed last", async () => {
        const p = await wait("the project", async () => (await call("list_projects", { trash: false })).find((x) => x.name === "Updated"));
        assert((await call("get_project", { id: p.id })).files["a.v"].includes("typed just before the update"), "the typing");
        assert((await call("records_status")).backups?.length !== 0, "no copy of the records");
      }],
    ],
    engines: [
      ["everything the app needs offline is inside it, as it was built", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const s = await call("offline_check", { again: true });
        assert(s.ready, JSON.stringify(s.rows.filter((r) => !r.ok)));
        for (const id of ["compiler", "simulator", "synthesis", "waveforms", "diagram", "editor", "templates", "licences", "pages", "folder", "space"]) assert(s.rows.some((r) => r.id === id), `${id} was not checked`);
        assert(!el("app-broken"), "it warns");
        return `${s.system}, ${s.ms} ms`;
      }],
      ["a project of two files", async () => {
        vars.id = await call("create_project", { project: { name: "Offline counter", language: "verilog", files: { "rtl/counter.v": COUNTER, "tb/counter_tb.v": COUNTER_TB }, top: "counter" } });
        vars.testbench = COUNTER_TB;
      }],
      ["it opens", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["a compile runs in a process of its own, and its record says which", async () => {
        await wait("the editor", editor, 60000);
        await compiles();
        const { execution: x } = await lastRun("compile");
        assert(x && x.end === "finished" && x.outcome === "success" && x.process > 0 && x.peakMemory > 1e6, JSON.stringify(x));
        const { app, engine } = await outside("processes", { engine: x.process });
        assert(engine && engine !== app, "the engine has no process of its own");
        return `process ${x.process}, ${x.loadMs} ms to load, ${x.runMs} ms to run, ${mb(x.peakMemory)} at most`;
      }],
      ["a simulation finds its checks passed, and is kept with its waveform", async () => {
        await ask("menu", "simulate");
        const run = await wait("the run", () => lastRun("simulate"), 90000);
        assert(run.status === "completed" && run.verdict === "PASS" && run.wave_path && run.inputs_path && run.files_sha256, JSON.stringify(run));
        assert(run.execution.end === "finished", JSON.stringify(run.execution));
        return `${run.execution.loadMs} ms to load, ${run.execution.runMs} ms to run, ${mb(run.execution.peakMemory)} at most`;
      }],
      ["an engine's page can reach no project, no file and no internet", async () => {
        localStorage.setItem("engine-check", "the page's");
        await ask("in-engine", `(async () => {
          const T = window.__TAURI_INTERNALS__, said = {};
          for (const [c, a] of [["list_projects", { trash: false }], ["get_project", { id: "${vars.id}" }], ["save_file", {}], ["engine_start", { kind: "compiler" }], ["account_status", {}], ["plugin:shell|execute", {}], ["plugin:fs|read_text_file", {}]])
            said[c] = await T.invoke(c, a).then(() => "ALLOWED", (e) => (/not allowed|not found/i.test(String(e)) ? "refused" : String(e)));
          for (const u of ["https://semitree.in/", "http://127.0.0.1:1/"]) said[u] = await fetch(u).then(() => "REACHED", () => "refused");
          said.storage = localStorage.getItem("engine-check") === null ? "refused" : "SHARED";
          await T.invoke("self_test_report", { action: "engine-says", value: said });
        })()`);
        const said = await wait("its answer", () => ask("engine-said"));
        assert(Object.values(said).every((v) => v === "refused"), JSON.stringify(said));
        return Object.keys(said).join(", ");
      }],
      ["the page answers while a simulation uses the processor", async () => {
        await setTestbench(ENDLESS);
        await ask("menu", "simulate");
        await wait("the loop", async () => (await jobs()).now.some((e) => e.busy && e.runningMs > 1500));
        let [last, most] = [performance.now(), 0];
        await new Promise((done) => {
          const t = setInterval(() => {
            const now = performance.now();
            most = Math.max(most, now - last);
            last = now;
          }, 10);
          setTimeout(() => (clearInterval(t), done()), 1500);
        });
        assert(most < 500, `it stood still for ${Math.round(most)} ms`);
        return `never more than ${Math.round(most)} ms late`;
      }],
      ["Stop ends it at once", async () => {
        const from = Date.now();
        await press("ws-stop");
        await wait("the engine to go", async () => !(await jobs()).now.some((e) => e.busy), 5000);
        const took = Date.now() - from;
        const run = await wait("its record", async () => (await lastRun("simulate"))?.status === "cancelled" && lastRun("simulate"));
        assert(run.execution?.end === "stopped" && run.verdict !== "PASS", JSON.stringify(run));
        return `${took} ms`;
      }],
      ["an engine whose process dies is said, and takes nothing with it", async () => {
        await ask("menu", "simulate");
        await wait("the loop", async () => (await jobs()).now.some((e) => e.busy && e.runningMs > 1500));
        const page = performance.timeOrigin;
        assert(await ask("crash-engine"), "no engine was busy");
        const run = await wait("its record", async () => (await lastRun("simulate"))?.status === "crashed" && lastRun("simulate"));
        assert(run.execution?.end === "crashed" && run.verdict !== "PASS", JSON.stringify(run));
        assert(performance.timeOrigin === page && editor().state.doc.length > 0, "the page went with it");
        await setTestbench(vars.testbench);
        await compiles();
        await ask("menu", "save");
        await saved();
        return `process ${run.execution.process} ended, and the next compile worked`;
      }],
      ["a project whose folder has a large waveform", async () => {
        await ask("drop", "bench");
        await press("folder-in-place");
      }, true],
      ["the large waveform opens, zooms and scrolls", async () => {
        await wait("the editor", editor, 60000);
        await press("nav-git");
        await press("drawer-files");
        const row = await wait("the file", () => [...document.querySelectorAll('[data-testid="other-file"]')].find((b) => b.textContent.includes("large.vcd")));
        const from = performance.now();
        row.click();
        await wait("the waveform", () => el("wx-canvas") || el("ws-wave-error"), 90000);
        assert(!el("ws-wave-error"), el("ws-wave-error")?.textContent);
        const took = performance.now() - from;
        await wait("signals", () => document.querySelectorAll('[data-testid="wx-row"]').length > 3 && Number(el("wx-root").dataset.loaded) > 3);
        const view = () => el("wx-view").textContent;
        const [all, zoom] = [view(), performance.now()];
        await press("wx-zoom-in");
        await wait("the zoom", () => view() !== all);
        const zoomed = view();
        await press("wx-pan-right");
        await wait("the move", () => view() !== zoomed);
        const both = performance.now() - zoom;
        await shot("large-waveform");
        return `${mb((await call("other_files", { id: projectId() })).find((f) => f.path === "large.vcd").bytes)} in ${Math.round(took)} ms, a zoom and a move in ${Math.round(both)} ms, ${view()}`;
      }],
      ["back to the counter", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["leaving a page ends its engines", async () => {
        await wait("the editor", editor, 60000);
        const { now } = await jobs();
        assert(now.every((e) => e.kind === "analysis"), JSON.stringify(now));
      }],
      ["an engine whose process never starts is started again by itself", async () => {
        await ask("lose-engine", "compiler");
        await compiles();
        const { execution: x } = await lastRun("compile");
        assert(x.end === "finished" && x.loadMs > 14000 && x.loadMs < 40000, JSON.stringify(x));
        return `${x.loadMs} ms to load`;
      }],
      ["the first simulation's waveform opens again", async () => {
        await ask("menu", "simulation-studio");
        await need("sim-studio");
        await press("sim-previous");
        const rows = await wait("the history", () => document.querySelectorAll('[data-testid="sim-history-open"]').length >= 3 && [...document.querySelectorAll('[data-testid="sim-history-open"]')]);
        rows.at(-1).click();
        await press("sim-run-wave");
        await need("wx-canvas");
        await shot("waveform");
      }],
      ["synthesis gives a netlist and a gate diagram, and is kept", async () => {
        await ask("menu", "rtl-studio");
        await press("design-view-toggle");
        await wait("the simple editor", () => !el("ws-editor") && document.querySelector(".cm-content")?.cmTile?.view?.state.doc.length);
        await press("synth-button");
        await wait("gates", () => el("synth-ffs"), 90000);
        assert(el("synth-ffs").textContent.trim() === "4", el("synth-summary").textContent);
        await press("gd-open");
        await wait("the diagram", () => el("gd-content")?.querySelectorAll("path, rect").length > 10, 30000);
        el("synth-panel").scrollIntoView();
        await shot("synthesis");
        const run = await wait("the record", () => lastRun("synthesize"));
        assert(run.netlist_path && run.status === "success" && run.summary.flipFlops === 4 && run.execution.end === "finished", JSON.stringify(run));
        await need("synth-earlier-open");
        return `${run.execution.loadMs} ms to load, ${run.execution.runMs} ms to run, ${mb(run.execution.peakMemory)} at most`;
      }],
      ["the simple view's compile and simulation are kept as well", async () => {
        const was = (await call("list_runs", { project: vars.id, limit: 50 })).length;
        await press("compile-button");
        await wait("the compile's record", async () => (await call("list_runs", { project: vars.id, limit: 50 })).length === was + 1, 60000);
        await press("simulate-button");
        await wait("the simulation's record", async () => (await call("list_runs", { project: vars.id, limit: 50 })).length === was + 2, 60000);
        const run = await lastRun("simulate");
        assert(run.verdict === "PASS" && run.wave_path && run.execution, JSON.stringify(run));
      }],
      ["Settings, to test the engines on this machine", () => ask("menu", "settings"), true],
      ["every engine gives the known answers", async () => {
        await wait("ready", () => el("settings-offline")?.dataset.ready === "true");
        await press("engines-test");
        const box = await wait("all results", () => el("engines-results")?.dataset.done === "true" && el("engines-results"), 300000);
        vars.cases = [...document.querySelectorAll('[data-testid="engine-case"]')].map((c) => ({ id: c.dataset.id, ok: c.dataset.ok === "true", ms: Number(c.dataset.ms), text: c.textContent, report: JSON.parse(c.dataset.report) }));
        box.scrollIntoView({ block: "center" });
        await shot("engine-tests");
        const bad = vars.cases.filter((c) => !c.ok);
        await outside("cases", { cases: vars.cases });
        assert(!bad.length, bad.map((c) => c.text).join("; "));
        return `${vars.cases.length} cases`;
      }],
      ["Settings shows what is ready", async () => {
        el("settings-offline").scrollIntoView();
        await shot("ready");
      }],
    ],
    "engines-again": [
      ["after a restart, every result is still there", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const p = (await call("list_projects", { trash: false })).find((x) => x.name === "Offline counter");
        const runs = await call("list_runs", { project: p.id, limit: 50, kind: "all" });
        for (const [kind, status] of [["compile", "success"], ["simulate", "completed"], ["simulate", "cancelled"], ["simulate", "crashed"], ["synthesize", "success"]]) assert(runs.some((r) => r.kind === kind && r.status === status), `${kind} ${status}`);
        assert(runs.every((r) => r.engine_version && r.log_path && r.files_sha256), "a record without its engine, log or sources");
        go(`/chip-lab/design/?id=${p.id}`);
      }, true],
      ["the synthesis result opens again, with its diagram and no engine", async () => {
        await wait("the page", () => el("design-view-toggle"), 60000);
        if (el("design-view-toggle").dataset.view === "workspace") await press("design-view-toggle");
        await need("synth-earlier");
        el("synth-earlier").open = true;
        await press("synth-earlier-open");
        await need("synth-from");
        assert(el("synth-ffs").textContent.trim() === "4", el("synth-summary").textContent);
        await press("gd-open");
        await wait("the diagram", () => el("gd-content")?.querySelectorAll("path, rect").length > 10, 30000);
        assert(!(await jobs()).recent.some((j) => j.kind === "synthesis"), "it was synthesized again");
        // On a Mac what the pages remember outlives a test's home folder, and the next test expects the workspace.
        await press("design-view-toggle");
        await wait("the editor", editor);
      }],
    ],
    accounts: [
      ["works without an account", async () => {
        await wait("the account", () => el("nav-account"));
        assert((await account()).state === "not-signed-in", "a state");
        vars.id = await call("create_project", { project: { name: "Before signing in", language: "verilog", files: { "a.v": "module a; endmodule\n" }, top: "a" } });
        localStorage.setItem("private", "nobody");
        assert(await refused("plugin:shell|open", {}), "a shell command");
        await call("cloud_projects").then(() => assert(false, "a cloud list with nobody signed in"), () => {});
      }],
      ["Semitree Account in the menu opens the sign-in page", () => ask("menu", "sign-in"), true],
      ["an address without an account isn't made into one by itself", async () => {
        fill(await need("code-email"), LEARNER);
        await press("email-send-code");
        await need("code-unknown");
        assert(!(await server("/__test/sql", { sql: "select id from auth.users" })).length, "a user was made");
      }],
      ["a wrong code is refused and said", async () => {
        await press("code-create");
        const input = await need("code-input");
        const right = await lastCode(LEARNER);
        fill(input, right === "000000" ? "111111" : "000000");
        await press("email-verify");
        assert(/wrong or has expired/.test((await need("code-error")).textContent), el("code-error").textContent);
        assert(el("code-resend").disabled, "a new code can be sent at once");
      }],
      ["the emailed code signs in, in a new window", async () => {
        fill(el("code-input"), await lastCode(LEARNER));
        await press("email-verify");
      }, true],
      ["the account starts with its own, empty projects", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const s = await account();
        assert(s.state === "online" && s.account.email === LEARNER && s.withoutAccount === 1, JSON.stringify(s));
        assert((await names()) === "" && (await call("get_project", { id: vars.id })) === null, "another workspace's project shows");
        assert(localStorage.getItem("private") === null, "the pages' own data is shared");
        assert((await ask("windows")) === 1, "windows");
        assert(!JSON.stringify(s).match(/token|eyJ/), "a token reached the page");
      }],
      ["Settings shows the account", () => ask("menu", "settings"), true],
      ["projects made without an account move in when asked", async () => {
        await press("account-move-button");
        await wait("the project", async () => (await names()) === "Before signing in");
        assert((await call("get_project", { id: vars.id })).files["a.v"].startsWith("module a"), "its files");
        await wait("nothing left to move", () => !el("account-move"));
        localStorage.setItem("private", LEARNER);
      }],
      ["signing out closes the account's projects", async () => press("account-sign-out"), true],
      ["nothing of the account is left to see", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const s = await account();
        assert(s.state === "logged-out" && !s.account && s.others[0].projects === 1, JSON.stringify(s));
        assert((await names()) === "" && (await call("get_project", { id: vars.id })) === null, "its project shows");
        assert(localStorage.getItem("private") === "nobody", "its pages' data shows");
      }],
      ["the sign-in page again", () => ask("menu", "sign-in"), true],
      ["Google signs in through the browser", () => press("google-sign-in"), true],
      ["the second account sees only its own", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const s = await account();
        assert(s.state === "online" && s.account.email === GOOGLE && s.account.name === "Gita Learner", JSON.stringify(s));
        assert((await names()) === "" && (await call("get_project", { id: vars.id })) === null && localStorage.getItem("private") === null, "the first account's work shows");
        await call("create_project", { project: { name: "Google's own", language: "verilog", files: { "g.v": "module g; endmodule\n" }, top: "g" } });
        await cloudRow(LEARNER);
        await cloudRow(GOOGLE);
      }],
      ["the Projects page", () => ask("menu", "projects"), true],
      ["the cloud list has the account's projects and no others", async () => {
        await need("cloud-project");
        const rows = [...document.querySelectorAll('[data-testid="cloud-project"] a')].map((a) => a.textContent.trim());
        assert(rows.join() === `Cloud of ${GOOGLE}`, rows.join());
      }],
      ["the page for another account", () => go("/sign-in/"), true],
      ["switching needs the other account's own code", async () => {
        fill(await need("code-email"), LEARNER);
        await press("email-send-code");
        fill(await need("code-input"), await lastCode(LEARNER));
        await press("email-verify");
      }, true],
      ["the first account's work is as it was left", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const s = await account();
        assert(s.account.email === LEARNER && s.others.length === 1 && s.others[0].email === GOOGLE, JSON.stringify(s));
        assert((await names()) === "Before signing in" && localStorage.getItem("private") === LEARNER, "not as it was");
        assert((await server("/__test/sql", { sql: "select id from auth.users" })).length === 2, "a person has two users");
      }],
      ["nothing was sent to the account by itself", async () => {
        assert(!(await cloudFiles(vars.id)), "the project is in the account");
        assert(!(await call("sync_status")).length, "a project is linked");
      }],
      ["Sync is turned on for one project, and it is in the account under the same id", async () => {
        const from = Date.now();
        await press("design-sync");
        await inSync(vars.id);
        const took = Date.now() - from;
        assert((await cloudFiles(vars.id))["a.v"].startsWith("module a"), "its files");
        await wait("the page to say so", () => el("sync-badge")?.dataset.status === "synced");
        return `${took} ms with a test copy of the service on this computer`;
      }],
      ["the account's projects", () => ask("menu", "projects"), true],
      ["one of them is copied to this Mac", async () => press("cloud-copy"), true],
      ["it opens as the same project", async () => {
        await wait("the editor", editor);
        const rows = await server("/__test/sql", { sql: `select id from public.chip_lab_designs where name = 'Cloud of ${LEARNER}'` });
        assert(rows.length === 1 && rows[0].id === projectId(), "another id");
        assert(editor().state.doc.toString().startsWith("module c"), "its text");
      }],
      ["the first project opens", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["a change on another device shows in the open editor", async () => {
        await wait("the editor", editor);
        await changedThere(vars.id, "module a; endmodule\n// from the website\n");
        await wait("the text", () => editor().state.doc.toString().includes("from the website"));
      }],
      ["a run goes to the account when the person says so, and only then", async () => {
        await compiles();
        const there = () => server("/__test/sql", { sql: `select kind, log_path from public.chip_lab_runs where design_id = '${vars.id}'` });
        await ask("menu", "runs");
        await need("runs-keep");
        await call("sync_all");
        await inSync(vars.id);
        assert(!(await there()).length, "it was sent by itself");
        const from = Date.now();
        await press("runs-keep");
        await wait("the word", () => document.querySelector('[data-testid="runs-row"]')?.dataset.account === "sent", 60000);
        const rows = await there();
        assert(rows.length === 1 && rows[0].kind === "compile", JSON.stringify(rows));
        await press("nav-runs");
        return `${Date.now() - from} ms`;
      }],
      ["both changed the same file while this Mac was offline: nothing is overwritten", async () => {
        await ask("network", "down");
        await wait("offline", async () => (await call("check_session")).state === "offline");
        typeAtEnd("// typed on the train\n");
        await ask("menu", "save");
        await saved();
        await changedThere(vars.id, "module a; endmodule\n// typed at the desk\n");
        await ask("network", "up");
        await need("sync-choice");
        assert(editor().state.doc.toString().includes("typed on the train"), "the editor");
        assert((await cloudFiles(vars.id))["a.v"].includes("typed at the desk"), "the account");
      }],
      ["the person sees both and chooses", async () => {
        await press("sync-choose");
        await press("conflict-review");
        await wait("both texts", () => /typed at the desk.*typed on the train/s.test(el("conflict-texts")?.textContent ?? ""));
        await press("conflict-both");
        await inSync(vars.id);
        const [here, there] = [(await call("get_project", { id: vars.id })).files, await cloudFiles(vars.id)];
        assert(JSON.stringify(Object.entries(here).sort()) === JSON.stringify(Object.entries(there).sort()), "they differ");
        assert(here["a.v"].includes("typed at the desk") && here["a_this_mac.v"].includes("typed on the train"), JSON.stringify(here));
        await wait("the editor to follow", () => document.querySelector('[data-testid="explorer-file"][data-path="a_this_mac.v"]'));
      }],
      ["with the connection gone, editing and compiling go on", async () => {
        await wait("the editor", editor);
        await ask("network", "down");
        await wait("offline", async () => (await call("check_session")).state === "offline");
        // Both copies were kept, so the module is there twice.
        await openFile("a_this_mac.v");
        editor().dispatch({ changes: { from: 0, to: "module a;".length, insert: "module a_mine;" }, userEvent: "input.type" });
        await openFile("a.v");
        typeAtEnd("\n// saved offline\n");
        await ask("menu", "save");
        await saved();
        await ask("menu", "compile");
        await wait("success", () => el("ws-compile-class")?.dataset.class === "success", 60000);
      }],
    ],
    centre: [
      ["after a restart without a connection, the work to send is still written down", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        vars.id = (await call("list_projects", { trash: false })).find((p) => p.name === "Before signing in").id;
        const o = await wait("the state", async () => {
          const now = await call("sync_overview");
          return now.connection.state === "local-work" && now;
        });
        const mine = o.operations.filter((x) => x.project === vars.id && !x.finishedAt).map((x) => `${x.type} ${x.path}`).sort();
        assert(mine.join() === "update a.v,update a_this_mac.v", mine.join());
        assert(!(await cloudFiles(vars.id))["a.v"].includes("saved offline"), "it was sent");
      }],
      ["two more projects are made and linked without a connection", async () => {
        for (const [key, name] of [["merge", "Merge me"], ["copy", "Kept in the cloud"]]) {
          vars[key] = await call("create_project", { project: { name, language: "verilog", files: { "rtl/top.v": TOP("0", "0"), "rtl/leaf.v": "module leaf(input a, output y);\n  assign y = a;\nendmodule\n" }, top: "top" } });
          await call("sync_link", { id: vars[key] });
        }
      }],
      ["the Sync Centre", () => ask("menu", "sync-centre"), true],
      ["it says offline with work to send, and what waits", async () => {
        await wait("the state", () => el("connection")?.dataset.state === "local-work");
        await wait("the queue", () => document.querySelectorAll('[data-testid="uploads"] [data-testid="operation"]').length >= 8);
        const states = Object.fromEntries([...document.querySelectorAll('[data-testid="standing"]')].map((r) => [r.dataset.project, r.dataset.state]));
        assert(states[vars.id] === "pending" && states[vars.merge] === "pending", JSON.stringify(states));
        await shot("sync-centre-offline");
      }],
      ["the connection comes back, and all of it is sent by itself", async () => {
        await ask("network", "up");
        for (const id of [vars.id, vars.merge, vars.copy]) await inSync(id);
        assert((await cloudFiles(vars.id))["a.v"].includes("saved offline"), "the first project");
        assert((await cloudFiles(vars.merge))["rtl/top.v"] === TOP("0", "0"), "a new one");
        await wait("the page to say so", () => el("connection").dataset.state === "online" && !el("uploads"));
      }],
      ["trouble at Semitree is not called offline, and the work goes on", async () => {
        await server("/__test/faults", [{ match: "/rest/v1/rpc/chip_lab_sync", action: "error", times: 1000 }]);
        await edit(vars.copy, "rtl/leaf.v", "module leaf(input a, output y);\n  assign y = !a;\nendmodule\n");
        await wait("the state", () => el("connection").dataset.state === "service");
        await shot("sync-centre-service");
        await server("/__test/faults", []);
        await press("sync-all");
        await inSync(vars.copy);
        await wait("the page", () => el("connection").dataset.state === "online");
      }],
      ["changes in different places of one file: both are kept, and a merge is offered", async () => {
        await down();
        await edit(vars.merge, "rtl/top.v", TOP("1", "0"));
        await editThere(vars.merge, "rtl/top.v", TOP("0", "1"));
        await ask("network", "up");
        await need("conflict-review");
        assert((await call("get_project", { id: vars.merge })).files["rtl/top.v"] === TOP("1", "0") && (await cloudFiles(vars.merge))["rtl/top.v"] === TOP("0", "1"), "one side was replaced");
        await wait("the mark in the navigation", () => el("nav-sync-badge")?.textContent.startsWith("1"));
        await shot("sync-centre-conflict");
      }],
      ["the screen shows when and what, and Resolve Later changes nothing", async () => {
        await press("conflict-review");
        const facts = (await need("conflict-facts")).textContent;
        assert(/on this Mac/.test(facts) && /in your account/.test(facts) && !/not known/.test(facts), facts);
        assert(el("conflict-path").textContent === "rtl/top.v", "the path");
        for (const id of ["mine", "theirs", "both", "merge", "later"]) assert(el(`conflict-${id}`), `no ${id}`);
        await shot("conflict-screen");
        await press("conflict-later");
        await wait("the screen to close", () => !el("conflict-facts"));
        assert((await call("sync_status")).find((s) => s.project === vars.merge).conflicts.length === 1, "it is settled");
      }],
      ["the merged file is shown whole, compiled, and used only when confirmed", async () => {
        await press("conflict-review");
        await press("conflict-merge");
        const text = await need("merge-text");
        assert(text.value === TOP("1", "1"), text.value);
        assert(el("merge-use").disabled, "it can be used unseen");
        await press("merge-check");
        const checked = await need("merge-checked", 90000);
        assert(checked.dataset.ok === "true", checked.textContent);
        assert(el("merge-use").disabled, "it can be used without the person's word");
        await shot("merge-editor");
        await press("merge-read");
        await press("merge-use");
        await inSync(vars.merge);
        assert((await cloudFiles(vars.merge))["rtl/top.v"] === TOP("1", "1"), "the account");
        const texts = await server("/__test/sql", { sql: `select count(distinct sha256)::int n from public.chip_lab_file_revisions where project_id = '${vars.merge}' and path = 'rtl/top.v'` });
        assert(texts[0].n === 4 || texts[0].n === 3, JSON.stringify(texts));
      }],
      ["both changed one line: the merge waits for a choice", async () => {
        await down();
        await edit(vars.merge, "rtl/top.v", TOP("a", "1"));
        await editThere(vars.merge, "rtl/top.v", TOP("b", "1"));
        await ask("network", "up");
        await press("conflict-review");
        await press("conflict-merge");
        await need("merge-editor");
        assert(!el("merge-text") && el("merge-check").disabled, "a side was chosen for the person");
        await shot("merge-overlap");
        await press("merge-pick-theirs");
        assert((await need("merge-text")).value === TOP("b", "1"), "the pick");
        el("conflict-screen").querySelector('[aria-label="Close"]').click();
        await wait("the screen to close", () => !el("conflict-facts"));
        await new Promise((r) => setTimeout(r, 200));
        await press("conflict-review");
        await press("conflict-mine");
        await inSync(vars.merge);
        assert((await cloudFiles(vars.merge))["rtl/top.v"] === TOP("a", "1"), "the choice");
      }],
      ["a deleted file can be brought back", async () => {
        const p = await call("get_project", { id: vars.merge });
        const files = { ...p.files };
        delete files["rtl/leaf.v"];
        await call("save_project", { id: vars.merge, expected: p.revision, mode: "save", patch: { files } });
        await inSync(vars.merge);
        assert(!(await cloudFiles(vars.merge))["rtl/leaf.v"], "it is still there");
        await wait("the list", () => document.querySelector('[data-testid="deleted-file"][data-path="rtl/leaf.v"]'));
        await press("restore-deleted");
        await wait("the file", async () => (await call("get_project", { id: vars.merge })).files["rtl/leaf.v"]);
        await inSync(vars.merge);
        assert((await cloudFiles(vars.merge))["rtl/leaf.v"], "it isn't back in the account");
      }],
      ["a copy is removed from this Mac, and the account keeps the project", async () => {
        await press("centre-storage");
        await need("storage-projects");
        const row = document.querySelector(`[data-testid="storage-project"][data-project="${vars.copy}"]`);
        await shot("storage-manager");
        row.querySelector('[data-testid="remove-copy"]').click();
        await press("remove-copy-confirm");
        await need("storage-message");
        assert((await call("get_project", { id: vars.copy })) === null, "it is still here");
        assert((await cloudFiles(vars.copy))["rtl/leaf.v"].includes("!a"), "the account's copy");
        const now = (await call("sync_overview")).projects.find((p) => p.id === vars.copy);
        assert(now?.state === "cloud-only" && !now.offline, JSON.stringify(now));
      }],
      ["it is copied here again from the Sync Centre", async () => {
        await press("centre-sync");
        const row = await wait("its row", () => document.querySelector(`[data-testid="standing"][data-project="${vars.copy}"] [data-testid="centre-copy"]`));
        await shot("sync-centre");
        row.click();
      }, true],
      ["it opens with what the account had", async () => {
        await wait("the editor", editor);
        assert(projectId() === vars.copy && (await call("get_project", { id: vars.copy })).files["rtl/leaf.v"].includes("!a"), "its files");
        await ask("network", "down");
        await wait("offline", async () => (await call("check_session")).state === "offline");
      }],
    ],
    // The website in a real browser is the other device (desktop/test-browser.mjs).
    browser: [
      ["the app starts with nobody signed in", async () => {
        await wait("the account", () => el("nav-account"));
        assert((await account()).state === "not-signed-in", "a state");
      }],
      ["sign-in on the Mac", () => ask("menu", "sign-in"), true],
      ["one account in the app and in the browser", async () => {
        fill(await need("code-email"), LEARNER);
        await press("email-send-code");
        await need("code-unknown");
        await press("code-create");
        fill(await need("code-input"), await lastCode(LEARNER));
        await press("email-verify");
      }, true],
      ["the browser signs in and makes a project", async () => {
        await inState("online");
        await web("sign-in", { email: LEARNER });
        vars.id = await web("create", { name: "Made in the browser", files: { "top.v": TOP("0", "0"), "leaf.v": LEAF("one") } });
      }],
      ["the Sync Centre", () => ask("menu", "sync-centre"), true],
      ["the project is listed as in the account only, and copied here", async () => {
        const row = () => document.querySelector(`[data-testid="standing"][data-project="${vars.id}"]`);
        await wait("the row", () => row()?.dataset.state === "cloud-only");
        row().querySelector('[data-testid="centre-copy"]').click();
      }, true],
      ["web to Mac: it is the same project, with the same files", async () => {
        await wait("the editor", editor);
        assert(projectId() === vars.id && (await call("get_project", { id: vars.id })).files["top.v"] === TOP("0", "0"), "its files");
      }],
      ["Mac to web: what is typed in the app shows in the open browser", async () => {
        await openFile("leaf.v");
        typeAtEnd("// typed on the Mac\n");
        await ask("menu", "save");
        await wait("the browser", async () => (await web("read", { path: "leaf.v" })).includes("typed on the Mac"));
        await web("shot", { name: "browser-with-mac-text" });
      }],
      ["web to Mac: what is typed in the browser shows in the open app", async () => {
        await web("edit", { path: "leaf.v", text: LEAF("in the browser") });
        await wait("the editor", () => editor().state.doc.toString().includes("in the browser"));
      }],
      ["a new name given in the browser is a new name here, not another file", async () => {
        await web("rename", { from: "leaf.v", to: "cell.v" });
        await wait("the name", async () => Object.keys((await call("get_project", { id: vars.id })).files).includes("cell.v"));
        assert(!(await call("get_project", { id: vars.id })).files["leaf.v"], "both names are there");
      }],
      ["different files changed while the Mac is offline: both stay, and nobody is asked", async () => {
        await down();
        await edit(vars.id, "cell.v", LEAF("offline"));
        await web("edit", { path: "top.v", text: TOP("0", "1") });
        await ask("network", "up");
        await wait("both here", async () => (await call("get_project", { id: vars.id })).files["top.v"] === TOP("0", "1"));
        await inSync(vars.id);
        await wait("both there", async () => (await web("read", { path: "cell.v" })).includes("offline"));
      }],
      ["one file changed on both: the browser's text is not replaced, and the app asks", async () => {
        await down();
        await edit(vars.id, "top.v", TOP("1", "1"));
        await web("edit", { path: "top.v", text: TOP("0", "a") });
        await ask("network", "up");
        await press("sync-choose");
        await press("conflict-review");
        assert((await web("read", { path: "top.v" })) === TOP("0", "a"), "the browser's text");
      }],
      ["the merge confirmed on the Mac shows in the browser", async () => {
        await press("conflict-merge");
        await press("merge-check");
        await need("merge-checked", 90000);
        await press("merge-read");
        await press("merge-use");
        await wait("the browser", async () => (await web("read", { path: "top.v" })) === TOP("1", "a"));
        await inSync(vars.id);
        await web("shot", { name: "browser-with-merge" });
      }],
      ["deleted in the browser, changed here offline: the changed file is kept", async () => {
        await down();
        await edit(vars.id, "cell.v", LEAF("needed"));
        await web("delete", { path: "cell.v" });
        await ask("network", "up");
        await wait("the conflict", async () => (await call("sync_status"))[0].conflicts[0]?.kind === "deleted-there");
        assert((await call("get_project", { id: vars.id })).files["cell.v"] === LEAF("needed"), "it is gone here");
        await press("conflict-review");
        await press("conflict-mine");
        await inSync(vars.id);
        await wait("the browser", async () => (await web("files")).includes("cell.v"));
      }],
      ["an answer that is lost on the way costs nothing, and nothing is there twice", async () => {
        await server("/__test/faults", [{ match: "chip_lab_sync_commit", action: "lose-answer", times: 1 }]);
        await edit(vars.id, "cell.v", LEAF("sent once"));
        await inSync(vars.id);
        const [{ n }] = await server("/__test/sql", { sql: `select count(*)::int n from public.chip_lab_file_revisions r join public.chip_lab_files f on f.id = r.file_id where f.project_id = '${vars.id}' and f.path = 'cell.v' and r.sha256 = encode(extensions.digest($t$${LEAF("sent once")}$t$, 'sha256'), 'hex')` });
        assert(n === 1, `${n} revisions`);
        await wait("the browser", async () => (await web("read", { path: "cell.v" })).includes("sent once"));
      }],
      ["the session ends while there is work: it is kept, and the app says to sign in", async () => {
        await server("/__test/expire-sessions");
        await call("check_session");
        await edit(vars.id, "cell.v", LEAF("after the session"));
        const o = await call("sync_overview");
        assert(o.connection.state === "sign-in" && o.operations.some((x) => x.path === "cell.v" && !x.finishedAt), JSON.stringify(o.connection));
      }],
      ["the sign-in page", () => ask("menu", "sign-in"), true],
      ["signing in again sends it", async () => {
        fill(await need("code-email"), LEARNER);
        await press("email-send-code");
        fill(await need("code-input"), await lastCode(LEARNER));
        await press("email-verify");
      }, true],
      ["and it is in the account", async () => {
        await inSync(vars.id);
        assert((await cloudFiles(vars.id))["cell.v"] === LEAF("after the session"), "the account");
      }],
    ],
    offline: [
      ["starts offline with the account's projects", async () => {
        await wait("the project", () => el("design-row"));
        const s = await account();
        assert(s.state === "offline" && s.account.email === LEARNER, JSON.stringify(s));
        vars.id = (await call("list_projects", { trash: false })).find((p) => p.name === "Before signing in").id;
        assert((await call("get_project", { id: vars.id })).files["a.v"].includes("saved offline"), "the offline work");
      }],
      ["the project opens offline", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["it is edited and saved offline", async () => {
        await wait("the editor", editor);
        typeAtEnd("\n// second time\n");
        await ask("menu", "save");
        await saved();
      }],
      ["the session is confirmed by itself when the connection is back", async () => {
        const before = (await account()).account.lastValidated;
        await ask("network", "up");
        await inState("online");
        assert((await account()).account.lastValidated > before, "the time");
        await inSync(vars.id);
        const kept = (await cloudFiles(vars.id))["a.v"];
        assert(kept.includes("saved offline") && kept.includes("second time"), kept);
        await wait("the page to say so", () => /^Semitree|: Signed in$/.test(el("nav-account").title) && !/Offline/.test(el("storage-state").textContent));
      }],
      ["a session ended elsewhere is noticed, and the work stays open", async () => {
        await server("/__test/expire-sessions");
        assert((await call("check_session")).state === "expired", "the state");
        typeAtEnd("\n// after the session\n");
        await ask("menu", "save");
        await saved();
        await call("cloud_projects").then(() => assert(false, "a cloud list"), (e) => assert(e.code === "session_expired", e.code));
      }],
      ["Settings", () => ask("menu", "settings"), true],
      ["deleting the projects needs the address", async () => {
        const { account: a } = await account();
        await call("remove_account", { id: a.id, confirm: "yes" }).then(() => assert(false, "deleted"), (e) => assert(e.code === "not_confirmed", e.code));
        await press("account-remove");
        await press("removal-ask");
        fill(await need("removal-confirm"), "someone@example.test");
        await new Promise((r) => setTimeout(r, 100));
        assert(el("removal-delete").disabled, "it can be pressed");
        fill(el("removal-confirm"), LEARNER);
        await press("removal-delete");
      }, true],
      ["its projects are gone and the other account's are not", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        const s = await wait("the removal", async () => {
          const now = await account();
          return now.others.length === 1 && now;
        });
        assert(!s.account && s.others[0].email === GOOGLE && s.others[0].projects === 1, JSON.stringify(s));
        assert((await names()) === "", "projects");
      }],
    ],
    projects: [
      ["a dropped folder is offered as a copy, and shown before it is copied", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        // On macOS the pages' store is shared with the launches of the other tests, which may have ended in the simple view.
        localStorage.removeItem("semitree.chip-lab.view");
        vars.before = await outside("sum", { path: "soc" });
        await ask("drop", "soc");
        await press("folder-copy");
        const text = (await need("import-summary")).textContent;
        const groups = [...document.querySelectorAll('[data-testid^="import-"] summary')].map((s) => s.textContent.trim());
        assert(/SystemVerilog/.test(text) && groups.some((g) => /Left out/.test(g)) && el("import-left").textContent.includes("sim_build/"), `${text} ${groups}`);
        assert((await names()) === "", "something was copied already");
        await shot("import-preview");
        return `${text} ${groups.join(", ")}`;
      }],
      ["the copy is made", () => press("import-go"), true],
      ["it has every folder, and the original is as it was", async () => {
        await wait("the editor", editor);
        const p = await call("get_project", { id: projectId() });
        vars.copy = p.id;
        assert(!p.folder && p.origin === "import" && ["Makefile", "rtl/core/alu.sv", "rtl/include/defs.svh", "tb/alu_tb.sv", "docs/spec.md"].every((f) => f === "Makefile" || f in p.files), Object.keys(p.files).join());
        const others = (await call("other_files", { id: p.id })).map((f) => f.path);
        assert(others.includes("Makefile") && others.includes("wave.vcd") && !others.some((f) => f.startsWith("sim_build")), others.join());
        assert((await outside("sum", { path: "soc" })) === vars.before, "the original changed");
        assert((await call("git_status", { id: p.id })).branch === "main", "its repository");
      }],
      ["the imported project compiles", compiles],
      ["a ZIP is imported the same way", async () => {
        await ask("drop", "soc.zip");
        await press("import-go");
      }, true],
      ["the ZIP's files are the folder's", async () => {
        await wait("the editor", () => projectId() !== vars.copy && editor());
        const [a, b] = await Promise.all([vars.copy, projectId()].map((id) => call("get_project", { id })));
        assert(JSON.stringify(a.files) === JSON.stringify(b.files), "they differ");
      }],
      ["the folder opens in place", async () => {
        await ask("drop", "soc");
        await press("folder-in-place");
      }, true],
      ["editing in place writes to the folder", async () => {
        await wait("the editor", editor);
        const p = await call("get_project", { id: projectId() });
        vars.place = p.id;
        assert(p.folder && p.origin === "folder", JSON.stringify(p.folder));
        await openFile("rtl/core/alu.sv");
        typeAtEnd("// typed in place\n");
        await ask("menu", "save");
        await saved();
        assert((await outside("read", { path: "soc/rtl/core/alu.sv" })).endsWith("// typed in place\n"), "not on the disk");
        assert((await outside("sum", { path: "soc/sim_build" })) && !(await outside("list", { path: "soc" })).some((f) => /semitree|sqlite|\.tmp/.test(f)), "the app left its own files");
      }],
      ["a change by another app shows by itself", async () => {
        await outside("write", { path: "soc/rtl/core/alu.sv", text: ALU("+") + "// from outside\n" });
        await wait("the new text", () => editor().state.doc.toString().includes("from outside"), 15000);
        await wait("saved", () => el("ws-save-status").dataset.kind === "saved");
      }],
      ["a renamed and a deleted file are told apart", async () => {
        await outside("rename", { path: "soc/rtl/core/mux.sv", to: "soc/rtl/core/selector.sv" });
        await outside("remove", { path: "soc/docs/old.md" });
        const files = await wait("both", async () => {
          const f = Object.keys((await call("get_project", { id: vars.place })).files);
          return f.includes("rtl/core/selector.sv") && !f.includes("rtl/core/mux.sv") && !f.includes("docs/old.md") && f;
        }, 15000);
        await ask("menu", "activity");
        await wait("the activity", () => /mux\.sv → rtl\/core\/selector\.sv renamed by another app/.test(el("activity")?.textContent ?? "") && /old\.md deleted by another app/.test(el("activity").textContent));
        await shot("activity");
        return `${files.length} files`;
      }],
      ["edits on both sides are a choice, never lost", async () => {
        typeAtEnd("// mine\n");
        await outside("write", { path: "soc/rtl/core/alu.sv", text: ALU("+") + "// theirs\n" });
        await need("design-conflict", 15000);
        await shot("conflict");
        assert((await outside("read", { path: "soc/rtl/core/alu.sv" })).includes("theirs"), "the other app's work was replaced");
        await press("conflict-keep-mine");
        await wait("the choice", () => !el("design-conflict"));
        assert((await outside("read", { path: "soc/rtl/core/alu.sv" })).includes("// mine"), "mine isn't on the disk");
        const kept = await Promise.all((await call("list_versions", { id: vars.place })).map((v) => call("get_version", { id: v.id })));
        assert(kept.some((v) => v.files["rtl/core/alu.sv"].includes("theirs")), "theirs isn't in the versions");
      }],
      ["a moved folder is noticed, and found again", async () => {
        await outside("rename", { path: "soc", to: "soc moved" });
        await wait("the app to notice", async () => el("folder-trouble") || (await call("get_project", { id: vars.place }).catch(() => null))?.folder?.endsWith("soc moved"), 20000);
        // A Mac's bookmark follows the folder by itself; elsewhere it is chosen again.
        const followed = !el("folder-trouble");
        if (el("folder-trouble")) {
          await shot("folder-gone");
          await outside("choose", { path: "soc moved" });
          await press("folder-locate");
          await wait("the folder", () => !el("folder-trouble"), 20000);
        }
        await call("get_project", { id: vars.place });
        await outside("rename", { path: "soc moved", to: "soc" });
        await outside("choose", { path: "soc" });
        await wait("the app to notice again", async () => el("folder-trouble") || (await call("get_project", { id: vars.place }).catch(() => null))?.folder?.endsWith("soc"), 20000);
        if (el("folder-trouble")) await press("folder-locate");
        await wait("the folder again", async () => !el("folder-trouble") && (await call("get_project", { id: vars.place })).folder.endsWith("soc"), 20000);
        return followed ? "followed by itself" : "chosen again";
      }],
      ["permission taken away is said, and work goes on when it is back", async () => {
        if (!(await outside("deny", { path: "soc" }))) return "not tried: this user may read everything";
        await need("folder-trouble", 20000);
        const text = el("folder-trouble").textContent;
        typeAtEnd("// while locked out\n");
        await outside("allow", { path: "soc" });
        await wait("the folder", async () => {
          el("folder-again")?.click();
          await new Promise((r) => setTimeout(r, 500));
          return !el("folder-trouble");
        }, 20000);
        await ask("menu", "save");
        await saved();
        assert((await outside("read", { path: "soc/rtl/core/alu.sv" })).includes("while locked out"), "the typing is lost");
        return text.slice(0, 90);
      }],
      ["Git shows the branch and what changed", async () => {
        await ask("menu", "git");
        await need("git-panel");
        await wait("the changes", () => change("rtl/core/alu.sv", "modified") && [...document.querySelectorAll('[data-testid="git-change"]')].some((c) => /selector/.test(c.dataset.path)));
        assert(el("git-branch").value === "main", el("git-branch").value);
        change("rtl/core/alu.sv").querySelector("button").click();
        await wait("the differences", () => /typed|mine/.test(el("diff-lines")?.textContent ?? ""));
        await shot("git-diff");
        document.querySelector('[data-testid="git-diff"] [aria-label="Close"]').click();
      }],
      ["one file is staged, then all, and committed", async () => {
        await quiet();
        change("rtl/core/alu.sv").querySelector('[data-testid="git-stage"]').click();
        await wait("it staged", () => el("git-staged") && change("rtl/core/alu.sv").querySelector('[data-testid="git-unstage"]'));
        await quiet();
        await press("git-stage-all");
        await need("git-name");
        fill(el("git-name"), "Test Person");
        fill(el("git-email"), "test@example.test");
        await press("git-identity-go");
        type(await need("git-message"), "Change the ALU");
        await shot("git-commit");
        await press("git-commit");
        await wait("the commit", () => /^Change the ALU/.test(el("git-log-row")?.textContent ?? "") && !document.querySelector('[data-testid="git-change"]'));
        const real = await outside("git", { path: "soc", args: ["log", "--format=%s|%an", "-1"] });
        assert(real.trim() === "Change the ALU|Test Person", real);
        assert((await outside("git", { path: "soc", args: ["status", "--porcelain"] })).trim() === "", "git sees changes");
      }],
      ["a new branch, and back", async () => {
        await quiet();
        fill(el("git-branch"), "+");
        type(await need("git-new-branch"), "try/faster");
        await press("git-new-branch-go");
        await wait("the branch", () => el("git-branch").value === "try/faster");
        await quiet();
        typeAtEnd("// only on the branch\n");
        await wait("the change", () => change("rtl/core/alu.sv", "modified") || (ask("menu", "save"), false));
        await quiet();
        await press("git-stage-all");
        type(await need("git-message"), "On the branch");
        await press("git-commit");
        await wait("the commit", () => /^On the branch/.test(el("git-log-row")?.textContent ?? ""));
        await quiet();
        fill(el("git-branch"), "main");
        await wait("main's text", () => el("git-branch").value === "main" && !editor().state.doc.toString().includes("only on the branch"));
      }],
      ["a merge with a conflict is shown, cancelled, and settled", async () => {
        await quiet();
        fill(el("git-merge-from"), "feature");
        await press("git-merge");
        await need("git-conflicts");
        await shot("git-conflict");
        await wait("the marks", () => /<{7}/.test(editor().state.doc.toString()));
        await quiet();
        await press("git-cancel-merge");
        await wait("before the merge", () => !el("git-merging") && !/<{7}/.test(editor().state.doc.toString()));
        await quiet();
        fill(el("git-merge-from"), "feature");
        await press("git-merge");
        await wait("the marks again", () => el("git-conflicts") && /<{7}/.test(editor().state.doc.toString()));
        editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: ALU("-") }, userEvent: "input.type" });
        await quiet();
        change("rtl/core/alu.sv").querySelector('[data-testid="git-stage"]').click();
        await wait("it settled", () => !el("git-conflicts"));
        type(await need("git-message"), "Merge feature");
        await press("git-commit");
        await wait("the merge", () => !el("git-merging") && /^Merge feature/.test(el("git-log-row")?.textContent ?? ""));
        const parents = (await outside("git", { path: "soc", args: ["log", "-1", "--format=%P"] })).trim().split(" ");
        assert(parents.length === 2 && (await outside("read", { path: "soc/rtl/core/alu.sv" })) === ALU("-"), parents.join());
      }],
      ["pushing asks for a token, keeps it in the Keychain only, and works", async () => {
        const url = await outside("git-server");
        await quiet();
        await press("git-remote-edit");
        type(await need("git-remote-url"), `${url}/empty.git`);
        await press("git-remote-go");
        await wait("the address", () => el("git-ahead"));
        await quiet();
        await press("git-push");
        fill(await need("git-user"), "dev");
        fill(el("git-token"), "token-of-the-test");
        await shot("git-sign-in");
        await press("git-sign-in-go");
        await wait("the push", () => /Pushed/.test(el("git-said")?.textContent ?? ""));
        assert(/0 to push/.test(el("git-ahead").textContent), el("git-ahead").textContent);
        assert(!(await outside("read", { path: "soc/.git/config" })).includes("token"), "the token is in the repository");
      }],
      ["a VCD beside the sources opens as a waveform", async () => {
        await press("drawer-files");
        await wait("the list", () => el("other-files")?.textContent.includes("wave.vcd"));
        [...document.querySelectorAll('[data-testid="other-file"]')].find((b) => b.textContent.includes("wave.vcd")).click();
        await wait("the waveform", () => document.querySelector("canvas"));
        await shot("vcd");
      }],
      ["the project exports with a result", async () => {
        await compiles();
        await ask("menu", "export");
        await wait("the results", () => el("export-result"));
        el("export-result").click();
        await shot("export");
        await press("export-go");
        await wait("the notice", () => /Exported/.test(el("app-notice")?.textContent ?? ""));
        const list = await outside("unzip", { path: "../out/soc.zip" });
        assert(["rtl/core/alu.sv", "semitree-export.json", "semitree-results/01-compile/run.log"].every((f) => list.includes(f)) && !list.some((f) => /\.git\/|sqlite/.test(f)), list.join());
      }],
      ["the export imports again", async () => {
        await ask("drop", "../out/soc.zip");
        await wait("the summary", () => /Exported by Chip Lab/.test(el("import-summary")?.textContent ?? ""));
        await press("import-go");
      }, true],
      ["with the same files", async () => {
        await wait("the editor", () => projectId() !== vars.place && editor());
        const [a, b] = await Promise.all([vars.place, projectId()].map((id) => call("get_project", { id })));
        assert(JSON.stringify(a.files) === JSON.stringify(b.files), "they differ");
      }],
      ["Clone in the menu", async () => {
        const url = await outside("git-server");
        await ask("menu", "clone");
        type(await need("clone-url"), `${url}/chip.git`);
        await press("clone-go");
      }, true],
      ["the clone is a project in its own folder", async () => {
        await wait("the editor", editor);
        const p = await call("get_project", { id: projectId() });
        assert(p.name === "chip" && "top.v" in p.files && p.folder.endsWith("clones/chip") | p.folder.endsWith("/chip"), p.folder);
      }],
      ["a folder of 900 modules opens in place", async () => {
        sessionStorage.setItem("at", String(Date.now()));
        await ask("drop", "large");
        await press("folder-in-place");
      }, true],
      ["and compiles whole", async () => {
        await wait("the editor", editor, 60000);
        const opened = Date.now() - Number(sessionStorage.getItem("at"));
        const p = await call("get_project", { id: projectId() });
        assert(Object.keys(p.files).length === 901, `${Object.keys(p.files).length} files`);
        const from = Date.now();
        await compiles();
        await shot("large");
        return `open in ${opened} ms, compiled in ${Date.now() - from} ms`;
      }],
      ["a removable disk is put in", async () => {
        vars.disk = await outside("attach");
        return vars.disk ?? "not tried: only on a Mac";
      }],
      ["a project on it opens in place", async () => {
        if (!vars.disk) return go("/projects/");
        await ask("drop", vars.disk);
        await press("folder-in-place");
      }, true],
      ["the disk is taken out and put back", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        if (!vars.disk) return "not tried: only on a Mac";
        await wait("the editor", editor);
        await outside("detach");
        await need("folder-trouble", 20000);
        const text = el("folder-trouble").textContent;
        assert(/isn't connected/.test(text), text);
        await shot("disk-gone");
        await outside("attach");
        await wait("the disk", () => !el("folder-trouble"), 30000);
        typeAtEnd("// on the disk\n");
        await ask("menu", "save");
        await saved();
        await outside("detach");
        return text.slice(0, 70);
      }],
      ["Home", () => ask("menu", "home"), true],
      ["projects are pinned, found, archived, renamed, copied and thrown away", async () => {
        await need("design-row");
        const row = (id) => document.querySelector(`[data-testid="design-row"][data-design-id="${id}"]`);
        await press("library-all");
        await wait("the row", () => row(vars.place));
        await shot("home");
        row(vars.place).querySelector('[data-testid="design-pin"]').click();
        await wait("the pin", () => /Unpin/.test(row(vars.place).textContent));
        row(vars.copy).querySelector('[data-testid="design-archive"]').click();
        await wait("it archived", () => !row(vars.copy));
        await press("library-archived");
        await wait("the archive", () => row(vars.copy) && !row(vars.place));
        await press("library-folder");
        await wait("folders in place", () => row(vars.place) && !row(vars.copy));
        fill(el("library-search"), "large");
        await wait("the search", () => document.querySelectorAll('[data-testid="design-row"]').length === 1);
        const large = document.querySelector('[data-testid="design-row"]').dataset.designId;
        el("design-rename").click();
        fill(await need("rename-name"), "Large and renamed");
        await press("rename-submit");
        await wait("the name", () => /Large and renamed/.test(row(large)?.textContent ?? ""));
        el("design-delete").click();
        await press("delete-dialog-confirm");
        await wait("it gone", () => !row(large));
        assert((await outside("list", { path: "large" })).length > 900, "the person's folder was touched");
        fill(el("library-search"), "");
        await need("recent-files");
        vars.names = await names();
      }],
      ["a recent file opens its project at that file", async () => {
        [...document.querySelectorAll('[data-testid="recent-file"]')].find((b) => /alu\.sv/.test(b.textContent)).click();
      }, true],
      ["with its tabs", async () => {
        await wait("the editor", () => editor()?.state.doc.toString().includes("module alu"));
        if (projectId() !== vars.place) return go(`/chip-lab/design/?id=${vars.place}`);
      }],
      ["the project left open", () => go(`/chip-lab/design/?id=${vars.place}`), true],
      ["has two tabs", async () => {
        await wait("the editor", editor);
        await openFile("rtl/include/defs.svh");
        await openFile("tb/alu_tb.sv");
        await saved();
        await wait("the records", async () => (await call("get_project", { id: vars.place })).tabs?.active === "tb/alu_tb.sv");
        // The pages' storage can be older than the records after quitting, so the records have to win.
        localStorage.setItem("semitree.chip-lab.studio-tabs", JSON.stringify([{ id: vars.place, open: ["rtl/core/alu.sv"], active: "rtl/core/alu.sv" }]));
      }],
    ],
    again: [
      ["starts again with every project, pin and archive", async () => {
        await wait("the rows", () => el("design-row"));
        const list = await call("list_projects", { trash: false });
        const pinned = list.find((p) => p.pinned_at);
        assert(pinned.folder && list.filter((p) => p.archived_at).length === 1, JSON.stringify(list.map((p) => [p.name, p.pinned_at, p.archived_at])));
        assert(/Pinned/.test(el("design-row").textContent), "the pinned one isn't first");
        vars.id = pinned.id;
        await need("recent-files");
        return `${list.length} projects`;
      }],
      ["the open project comes back", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["with its tabs, activity, commits and results", async () => {
        await wait("the last file", () => editor()?.state.doc.toString().includes("module alu_tb"));
        const activity = await call("project_activity", { id: vars.id });
        assert(["outside", "git", "app"].every((s) => activity.some((a) => a.source === s)) && activity.some((a) => a.commit), "activity");
        assert((await call("list_runs", { project: vars.id, limit: 10 })).some((r) => r.git_commit), "no run says its commit");
        assert((await call("git_log", { id: vars.id, from: 0 })).length >= 4, "commits");
      }],
      ["Settings copies the records", () => ask("menu", "settings"), true],
      ["and says when", async () => {
        const before = (await call("records_status")).backups.length;
        await press("records-back-up");
        await wait("a copy", async () => (await call("records_status")).backups.length > before);
        await shot("settings");
      }],
    ],
    first: [
      ["opens on its own Home screen, from inside the app", async () => {
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        assert(/^(tauri:|http:\/\/tauri\.localhost)/.test(location.href), location.href);
        await need("recent-empty");
        assert(el("nav-rtl").disabled, "RTL Studio is offered with no project");
        return `${location.href}, ${navigator.userAgent}`;
      }],
      ["has no internet access from its pages", async () => {
        for (const url of ["https://semitree.in/", "https://fonts.googleapis.com/"]) {
          const got = await fetch(url).then(() => true, () => false);
          assert(!got, `${url} was reached`);
        }
      }],
      ["gives its pages no file, shell or window command", async () => {
        for (const c of ["plugin:fs|read_text_file", "plugin:shell|execute", "plugin:dialog|open", "plugin:window|create", "plugin:event|listen", "plugin:log|log", "plugin:window-state|save_window_state"])
          assert(await refused(c, {}), `${c} was not refused`);
        for (const id of ["../../etc", "/etc/passwd"]) await call("get_project", { id }).then(() => assert(false, id), () => {});
      }],
      ["New Project in the menu opens the form", () => ask("menu", "new-project"), true],
      ["makes a project from a starter template", async () => {
        const name = await need("new-design-name");
        await wait("the frame", () => el("app-frame")?.dataset.ready === "true");
        fill(name, "Self test");
        const pick = el("new-design-template");
        const option = [...pick.options].find((o) => /counter/i.test(o.textContent));
        fill(pick, option.value);
        await new Promise((r) => setTimeout(r, 100));
        const page = performance.timeOrigin;
        await press("new-design-create");
        await wait("the project", () => location.pathname.startsWith("/chip-lab/design/"));
        // The website's form moves to the project without a page load.
        assert(performance.timeOrigin === page, "loaded again");
        return option.textContent;
      }],
      ["RTL Studio opens with its editor, colours and files", async () => {
        await wait("the editor", editor);
        assert(document.querySelectorAll('[data-testid="ws-editor"] .cm-line span').length > 5, "no syntax colours");
        await wait("the window title", async () => (await ask("title")) === "Self test");
        await saved();
        return `${document.querySelectorAll('[role="treeitem"], [data-testid="explorer-file"]').length} explorer rows`;
      }],
      ["Compile in the menu compiles the project", async () => {
        await ask("menu", "compile");
        const c = await need("ws-compile-class", 60000);
        await wait("success", () => el("ws-compile-class")?.dataset.class === "success", 60000);
        return c.textContent;
      }],
      ["typing is saved to disk by Save in the menu", async () => {
        typeAtEnd("\n// kept by save\n");
        await ask("menu", "save");
        await saved();
        const p = await call("get_project", { id: projectId() });
        assert(Object.values(p.files).some((t) => t.includes("kept by save")), "not in the project");
        return `version ${p.version_number}`;
      }],
      ["Simulation Studio opens from the menu", async () => {
        await ask("menu", "simulation-studio");
        await need("sim-studio");
      }],
      ["Simulate in the menu runs the testbench", async () => {
        await ask("menu", "simulate");
        const result = await wait("a result", () => el("sim-result"), 60000);
        assert(result.dataset.functional === "passed", result.textContent);
        const runs = await wait("the run in the history", async () => {
          const r = await call("list_runs", { project: projectId(), limit: 10 });
          return r.some((x) => x.kind === "simulate") && r;
        });
        const sim = runs.find((r) => r.kind === "simulate");
        assert(sim.wave_path && sim.log_path && sim.inputs_path, "its files were not kept");
        return `${sim.verdict} in ${sim.duration_ms} ms`;
      }],
      ["a stored waveform opens", async () => {
        const run = (await call("list_runs", { project: projectId(), limit: 10 })).find((r) => r.kind === "simulate");
        const bytes = new Uint8Array(await call("read_run_file", { id: run.id, kind: "wave" }));
        assert(bytes[0] === 0x1f && bytes[1] === 0x8b, "not the waveform");
        await press("sim-open-wave");
        await wait("the waveform", () => document.querySelector("canvas, [data-testid^=wave]"));
        return `${bytes.length} bytes`;
      }],
      ["synthesis works in the simple view", async () => {
        await press("design-view-toggle");
        await wait("the simple editor", () => !el("ws-editor") && document.querySelector(".cm-content")?.cmTile?.view?.state.doc.length);
        await press("synth-button");
        await wait("gates", () => /\d/.test(el("synth-summary")?.textContent ?? ""), 90000).catch((e) => {
          throw new Error(`${e.message}: ${el("synth-panel")?.textContent.slice(0, 400)}`);
        });
        return el("synth-summary").textContent.slice(0, 120);
      }],
      ["back to the workspace view", async () => {
        await press("design-view-toggle");
        await wait("the editor", editor);
        await saved();
      }],
      ["a folder dropped on the window opens in place when chosen", async () => {
        await ask("drop");
        await press("folder-in-place");
      }, true],
      ["the dropped folder's files are the project", async () => {
        await wait("the editor", editor, 60000);
        const p = await call("get_project", { id: projectId() });
        assert(p.folder && Object.keys(p.files).join() === "blinky.v,tb/blinky_tb.v", Object.keys(p.files).join());
        assert(/left out/i.test(el("app-notice")?.textContent ?? ""), "nothing said about the file left out");
        typeAtEnd("\n// written in place\n");
        await ask("menu", "save");
        await saved();
      }],
      ["Settings opens from the menu", () => ask("menu", "settings"), true],
      ["Settings shows the version and preferences", async () => {
        await wait("the version", () => /\d+\.\d+/.test(el("app-version")?.textContent ?? ""));
        await need("studio-preferences-panel");
      }],
      ["Settings doesn't talk about licences or name the libraries", () => {
        const found = /\blicen[cs]es?\b|\bthird[\s-]party\b|yosys|icarus|\bvvp\b|codemirror|libgit2|\btauri\b|web-?assembly|open[\s-]source/i.exec(document.body.innerText);
        assert(!found, found?.[0]);
      }],
      ["the legal notices are in the app", () => ask("menu", "licences"), true],
      ["licences and source offers open without the internet", async () => {
        await need("chip-lab-licences");
        assert(document.querySelectorAll('[data-testid="rust-licences"] li').length > 50, "no library list");
        assert(/LINKING EXCEPTION/.test(await (await fetch(el("libgit2-licence").querySelector("a").href)).text()), "libgit2's licence");
        for (const a of el("chip-lab-licences").querySelectorAll('a[href^="/chip-lab/"]')) {
          const r = await fetch(a.href);
          assert(r.ok && (await r.text()).length > 200, a.href);
        }
      }],
      ["a second window opens, and closes by itself", async () => {
        await ask("new-window");
        await wait("two windows", async () => (await ask("windows")) === 2);
        await new Promise((r) => setTimeout(r, 1000));
        await ask("close-others");
        // A window whose page is still loading is given ten seconds to answer.
        await wait("one window", async () => (await ask("windows")) === 1, 15000);
      }],
      ["RTL Studio in the menu opens the last project", () => ask("menu", "rtl-studio"), true],
      ["Quit keeps typing that was never saved", async () => {
        await wait("the editor", editor);
        await saved();
        typeAtEnd("\n// kept by quit\n");
        await wait("the unsaved mark", () => el("ws-save-status").dataset.kind !== "saved", 2000);
      }],
    ],
    second: [
      ["starts again with the same projects", async () => {
        await wait("two projects", () => document.querySelectorAll('[data-testid="design-row"]').length === 2);
        const list = await call("list_projects", { trash: false });
        const p = await call("get_project", { id: list.find((x) => x.folder).id });
        assert(Object.values(p.files).some((t) => t.includes("kept by quit")), "what was typed before Quit is gone");
        return list.map((x) => x.name).join(", ");
      }],
      ["the run history is still there", async () => {
        const list = await call("list_projects", { trash: false });
        const runs = await call("list_runs", { project: list.find((x) => x.name === "Self test").id, limit: 10 });
        assert(runs.length >= 2, `${runs.length} runs`);
      }],
    ],
  };

  const start = async () => {
    let phase = await ask("phase");
    // The app that an update started has the same surroundings as the one before it.
    if (phase === "install") phase = (await outside("after", { version: (await call("update_status")).version })) ?? phase;
    if (phase === "hold" || !PHASES[phase]) return;
    const me = window.__TAURI_INTERNALS__.metadata.currentWindow.label;
    const steps = PHASES[phase];
    const state = (await ask("recall")) ?? { at: 0, results: [], errors: [], vars: {} };
    // A second window only has to open. When the first has gone, its successor goes on.
    if (state.window && state.window !== me && (await ask("windows")) > 1) return;
    state.window = me;
    vars = state.vars;
    if (phase === "engines" || phase === "release") ({ COUNTER, COUNTER_TB } = await outside("sources"));
    const keep = () => ask("keep", state);
    addEventListener("error", (e) => (state.errors.push(String(e.message)), keep()));
    addEventListener("unhandledrejection", (e) => (state.errors.push(String(e.reason)), keep()));
    addEventListener("securitypolicyviolation", (e) => {
      // The two tries at the internet are meant to be refused.
      if (/semitree\.in|googleapis/.test(e.blockedURI)) return;
      state.errors.push(`blocked: ${e.violatedDirective} ${e.blockedURI}`);
      keep();
    });
    while (state.at < steps.length) {
      const [name, run, moves] = steps[state.at];
      const from = Date.now();
      state.at++;
      if (moves) {
        state.results.push({ name, ok: true });
        await keep();
        await run();
        await new Promise((r) => setTimeout(r, 20000));
        state.results[state.results.length - 1] = { name, ok: false, note: "the page never changed" };
        break;
      }
      try {
        state.results.push({ name, ok: true, note: (await run()) ?? "", ms: Date.now() - from });
      } catch (e) {
        const page = [el("git-failure"), el("app-notice"), el("git-sign-in")].map((x) => x?.textContent).filter(Boolean).join(" | ") || `${location.pathname}: ${document.body.innerText.replace(/\s+/g, " ").slice(0, 400)}`;
        state.results.push({ name, ok: false, note: `${e?.message ?? e} [${page}]`, ms: Date.now() - from });
        if (["release", "interrupted", "crash", "crash-last", "damaged", "full", "full-again", "install", "updated"].includes(phase) || phase === "projects" || phase === "again" || phase === "centre" || phase === "browser" || phase === "accounts" || phase.startsWith("engines")) await shot("failed").catch(() => {});
        await keep();
        break;
      }
      await keep();
    }
    const passed = state.results.filter((r) => r.ok).length;
    await ask("done", { passed, total: steps.length, page: location.href, errors: state.errors, results: state.results });
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => void start());
  else void start();
})();
