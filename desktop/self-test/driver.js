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
  const press = async (id) => (await wait(`${id} to be ready`, () => el(id) && !el(id).disabled && el(id))).click();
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
  const names = async () => (await call("list_projects", { trash: false })).map((p) => p.name).join();
  const LEARNER = "new.learner@example.test";
  const GOOGLE = "google.learner@example.test";
  const cloudRow = (email) => server("/__test/sql", { sql: `insert into public.chip_lab_designs (user_id, client_id, name, kind, files) select id, 'self-test', 'Cloud of ${email}', 'hdl', '{}' from auth.users where email = '${email}' returning id` });
  /** Kept from one step to later ones. */
  let vars = {};

  /** Steps marked `moves` end by leaving the page; the next one starts on the new page. */
  const PHASES = {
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
      ["its project opens", () => go(`/chip-lab/design/?id=${vars.id}`), true],
      ["with the connection gone, editing and compiling go on", async () => {
        await wait("the editor", editor);
        await ask("network", "down");
        await wait("offline", async () => (await call("check_session")).state === "offline");
        typeAtEnd("\n// saved offline\n");
        await ask("menu", "save");
        await saved();
        await ask("menu", "compile");
        await wait("success", () => el("ws-compile-class")?.dataset.class === "success", 60000);
      }],
    ],
    offline: [
      ["starts offline with the account's projects", async () => {
        await wait("the project", () => el("recent-project"));
        const s = await account();
        assert(s.state === "offline" && s.account.email === LEARNER, JSON.stringify(s));
        vars.id = (await call("list_projects", { trash: false }))[0].id;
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
      ["a folder dropped on the window opens in place", () => ask("drop"), true],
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
      ["the licences page is in the app", () => ask("menu", "licences"), true],
      ["licences and source offers open without the internet", async () => {
        await need("chip-lab-licences");
        assert(document.querySelectorAll('[data-testid="rust-licences"] li').length > 50, "no library list");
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
        await wait("one window", async () => (await ask("windows")) === 1, 9000);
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
        await wait("two projects", () => document.querySelectorAll('[data-testid="recent-project"]').length === 2);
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
    const phase = await ask("phase");
    if (phase === "hold" || !PHASES[phase]) return;
    const me = window.__TAURI_INTERNALS__.metadata.currentWindow.label;
    const steps = PHASES[phase];
    const state = (await ask("recall")) ?? { at: 0, results: [], errors: [], vars: {} };
    // A second window only has to open. When the first has gone, its successor goes on.
    if (state.window && state.window !== me && (await ask("windows")) > 1) return;
    state.window = me;
    vars = state.vars;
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
        state.results.push({ name, ok: false, note: String(e?.message ?? e), ms: Date.now() - from });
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
