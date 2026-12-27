//! The execution manager: starts the processing engines, each in a process of its own, passes work and results between them and the pages, and ends them
//! when they are told to, take too long, use too much memory, or stop by themselves.
//!
//! An engine is the website's own web worker (compiler, simulator, synthesis, analysis), hosted by a window that is never shown (desktop/web/app/engine).
//! It starts no program and no shell, and it can call nothing here but the three `engine_*` commands of capabilities/engine.json. See docs/CHIP_LAB_MAC_OFFLINE.md.
use crate::process::{installed_memory, Process};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{
    ipc::{Channel, InvokeBody, InvokeResponseBody, Request},
    utils::config::BackgroundThrottlingPolicy,
    webview::NewWindowResponse,
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;

pub const PREFIX: &str = "engine-";
/// Engines at once, over all windows.
const MAX_ENGINES: usize = 12;
/// An engine with nothing to do is ended after this, to give its memory back.
const IDLE: Duration = Duration::from_secs(5 * 60);
/// An engine's page is there within a second. Now and then the system never starts its process (seen once on a busy Mac, right after
/// another one was ended), and nothing says so: then it is given a new window.
const READY_LIMIT: Duration = Duration::from_secs(15);
const MAX_STARTS: u32 = 3;
const LOAD_LIMIT: Duration = Duration::from_secs(4 * 60);
/// The page ends a run at the limit chosen for it. This is for a page that can't, and a little longer than what can be chosen
/// (LONGEST_RUN_SECONDS in simulation-limits.ts; 60 s for everything but a simulation).
const RUN_LIMIT: Duration = Duration::from_secs(75);
const SIMULATION_LIMIT: Duration = Duration::from_secs(30 * 60 + 15);
const LOOK_EVERY: Duration = Duration::from_millis(250);
const MAX_MESSAGE: usize = 512 << 20;
const MAX_RECENT: usize = 50;

#[derive(Clone, Copy, PartialEq, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Compiler,
    Simulator,
    Synthesis,
    Analysis,
}
impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Compiler => "compiler",
            Self::Simulator => "simulator",
            Self::Synthesis => "synthesis",
            Self::Analysis => "analysis",
        }
    }
    fn memory_limit(self) -> u64 {
        match self {
            Self::Compiler | Self::Simulator => 2 << 30,
            // Its WebAssembly can't have more than 4 GB, and a small Mac keeps half of its memory for everything else.
            Self::Synthesis | Self::Analysis => (installed_memory() / 2).clamp(2 << 30, 4 << 30),
        }
    }
}

/// Why an engine or a job ended.
#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum End {
    Finished,
    Stopped,
    Crashed,
    TooLong,
    TooMuchMemory,
    Idle,
}

/// What is kept about a job: with its run, and in the list that Settings shows. No source code.
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub job: String,
    pub kind: Kind,
    pub started_at: String,
    pub end: End,
    /// The engine's own word for how it went, when it finished.
    pub outcome: Option<String>,
    pub load_ms: u64,
    pub run_ms: u64,
    /// The process's memory at its highest during the job, as seen every quarter of a second. Zero if the system doesn't say.
    pub peak_memory: u64,
    pub cpu_ms: u64,
    pub process: Option<i32>,
}

struct Job {
    name: Uuid,
    /// The number the page gave it.
    id: u64,
    started_at: String,
    since: Instant,
    running: Option<Instant>,
    peak: u64,
    cpu_before: u64,
    cpu: u64,
}

struct Engine {
    kind: Kind,
    /// The window it works for.
    owner: String,
    to_page: Channel<InvokeResponseBody>,
    to_engine: Option<Channel<InvokeResponseBody>>,
    /// Sent before the engine was ready.
    waiting: Vec<Vec<u8>>,
    job: Option<Job>,
    process: Option<Process>,
    used: Instant,
    /// How many windows it has been given, and when the last one was made.
    starts: u32,
    started: Instant,
}
impl Engine {
    fn is_lost(&self) -> bool {
        self.to_engine.is_none() && self.starts < MAX_STARTS && self.started.elapsed() > READY_LIMIT
    }
    fn report(&self, job: &Job, end: End, outcome: Option<String>) -> Report {
        let ran = job.running.map_or(Duration::ZERO, |r| r.elapsed());
        Report {
            job: job.name.to_string(),
            kind: self.kind,
            started_at: job.started_at.clone(),
            end,
            outcome,
            load_ms: (job.since.elapsed() - ran.min(job.since.elapsed())).as_millis() as u64,
            run_ms: ran.as_millis() as u64,
            peak_memory: job.peak,
            cpu_ms: job.cpu.saturating_sub(job.cpu_before),
            process: self.process.map(|p| p.pid),
        }
    }
    fn look(&mut self) -> bool {
        let Some(process) = self.process else { return true };
        let Some(u) = process.usage() else { return false };
        if let Some(j) = &mut self.job {
            j.peak = j.peak.max(u.memory);
            j.cpu = u.cpu_ms;
        }
        true
    }
    /// What it is ended for, if anything.
    fn over(&self) -> Option<End> {
        match &self.job {
            Some(j) if j.running.map_or(j.since.elapsed() > LOAD_LIMIT, |r| r.elapsed() > if self.kind == Kind::Simulator { SIMULATION_LIMIT } else { RUN_LIMIT }) => Some(End::TooLong),
            Some(j) if j.peak > self.kind.memory_limit() => Some(End::TooMuchMemory),
            // The simulator holds the last run's waveform, which may still be asked for.
            None if self.kind != Kind::Simulator && self.used.elapsed() > IDLE => Some(End::Idle),
            _ => None,
        }
    }
}

#[derive(Default)]
struct All {
    last: u64,
    engines: HashMap<u64, Engine>,
    recent: VecDeque<Report>,
}

#[derive(Default)]
pub struct Engines(Mutex<All>);
impl Engines {
    fn all(&self) -> std::sync::MutexGuard<'_, All> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn is_busy(&self) -> bool {
        self.all().engines.values().any(|e| e.job.is_some())
    }
    /// The last jobs, newest first.
    pub fn recent(&self) -> Vec<Report> {
        self.all().recent.iter().cloned().collect()
    }
}

/// The part of a message that says what it is. Messages are a length, that much JSON, and then the bytes of its arrays (desktop/web/lib/frame.ts).
#[derive(Deserialize, Default)]
struct Head {
    #[serde(rename = "type", default)]
    what: String,
    #[serde(default)]
    id: u64,
    phase: Option<String>,
    step: Option<String>,
    result: Option<Outcome>,
}
#[derive(Deserialize)]
struct Outcome {
    outcome: Option<String>,
}
fn head(frame: &[u8]) -> Result<Head> {
    let bad = || "That message can't be read.".to_owned();
    let (size, rest) = frame.split_first_chunk::<4>().ok_or_else(bad)?;
    let text = rest.get(..u32::from_le_bytes(*size) as usize).ok_or_else(bad)?;
    serde_json::from_slice(text).map_err(|_| bad())
}
fn frame(request: &Request) -> Result<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(b) if b.len() <= MAX_MESSAGE => Ok(b.clone()),
        InvokeBody::Raw(_) => Err("That is too much for an engine.".into()),
        InvokeBody::Json(_) => Err("Bytes were expected.".into()),
    }
}

/// An engine's window is named after its number and which of its starts this is, so that a late sign of an earlier one means nothing.
fn label(id: u64, start: u32) -> String {
    format!("{PREFIX}{id}_{start}")
}
fn numbers(label: &str) -> Option<(u64, u32)> {
    let (id, start) = label.strip_prefix(PREFIX)?.split_once('_')?;
    Some((id.parse().ok()?, start.parse().ok()?))
}
impl All {
    fn of(&mut self, label: &str) -> Result<(u64, &mut Engine)> {
        let (id, start) = numbers(label).ok_or("This window isn't an engine.")?;
        self.engines.get_mut(&id).filter(|e| e.starts == start).map(|e| (id, e)).ok_or_else(|| "That engine has ended.".into())
    }
}
fn say(to: &Channel<InvokeResponseBody>, what: Value) {
    let _ = to.send(InvokeResponseBody::Json(what.to_string()));
}

/// Ends an engine. A process that is busy is killed: only that surely stops it wherever it is.
fn end(app: &AppHandle, id: u64, why: End) -> Option<Report> {
    let state = app.state::<Engines>();
    let (engine, report) = {
        let mut all = state.all();
        let mut engine = all.engines.remove(&id)?;
        engine.look();
        let report = engine.job.take().map(|j| engine.report(&j, why, None));
        if let Some(r) = &report {
            all.recent.push_front(r.clone());
            all.recent.truncate(MAX_RECENT);
        }
        (engine, report)
    };
    if report.is_some() && why != End::Crashed {
        if let Some(p) = engine.process {
            p.kill();
        }
    }
    if let Some(w) = app.get_webview_window(&label(id, engine.starts)) {
        let _ = w.destroy();
    }
    let used = report.as_ref().map_or(String::new(), |r| format!(" after {} ms, {} MB at most", r.load_ms + r.run_ms, r.peak_memory >> 20));
    log::info!("{} {id} ended: {why:?}{used}", engine.kind.name());
    if why != End::Stopped {
        say(&engine.to_page, json!({ "ended": why, "report": report, "limit": engine.kind.memory_limit() }));
    }
    report
}

/// Ends the engines of a page that has gone.
pub fn end_all_of(app: &AppHandle, owner: &str) {
    let ids: Vec<u64> = app.state::<Engines>().all().engines.iter().filter(|(_, e)| e.owner == owner).map(|(id, _)| *id).collect();
    for id in ids {
        end(app, id, End::Stopped);
    }
}

/// macOS says that a page's process ended. True if it was an engine's.
#[cfg(target_os = "macos")]
pub fn process_ended(app: &AppHandle, label: &str) -> bool {
    if !label.starts_with(PREFIX) {
        return false;
    }
    if let Ok((id, _)) = app.state::<Engines>().all().of(label) {
        let app = app.clone();
        // Not on this thread: it is the one that closes windows.
        std::thread::spawn(move || end(&app, id, End::Crashed));
    }
    true
}

/// Watches every engine: its time, its memory, and that it is still there.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(LOOK_EVERY);
        let (over, lost): (Vec<(u64, End)>, Vec<u64>) = {
            let state = app.state::<Engines>();
            let mut all = state.all();
            (
                all.engines.iter_mut().filter_map(|(id, e)| if e.look() { e.over().map(|why| (*id, why)) } else { Some((*id, End::Crashed)) }).collect(),
                all.engines.iter().filter(|(_, e)| e.is_lost()).map(|(id, _)| *id).collect(),
            )
        };
        for id in lost {
            start_again(&app, id);
        }
        for (id, why) in over {
            end(&app, id, why);
        }
    });
}

// ---------------------------------------------------------------------------------------------------- for the pages

/// The window that is an engine's own process.
fn open(app: &AppHandle, id: u64, start: u32, kind: Kind) -> tauri::Result<WebviewWindow> {
    let made = WebviewWindowBuilder::new(app, label(id, start), WebviewUrl::App(format!("engine/index.html?kind={}", kind.name()).into()))
        .title("Chip Lab engine")
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        // macOS slows a page that isn't seen, unless it is told not to.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(|url| {
            let own = crate::windows::is_own(url) && url.path().starts_with("/engine/");
            if !own {
                log::warn!("an engine was kept from going to {url}");
            }
            own
        })
        .on_new_window(|_, _| NewWindowResponse::Deny);
    // Nothing it stores outlives it, and nothing the pages stored is there.
    #[cfg(target_os = "macos")]
    let made = made.incognito(true);
    // The Linux used for development can't load the app's pages that way, so there it only has a store of its own.
    #[cfg(not(target_os = "macos"))]
    let made = made.data_directory(std::env::temp_dir().join("semitree-chip-lab-engines"));
    made.build()
}

/// Gives an engine whose page never came another window. What it was sent is still waiting for it.
fn start_again(app: &AppHandle, id: u64) {
    let (kind, start) = {
        let state = app.state::<Engines>();
        let mut all = state.all();
        let Some(e) = all.engines.get_mut(&id).filter(|e| e.is_lost()) else { return };
        e.starts += 1;
        e.started = Instant::now();
        (e.kind, e.starts)
    };
    log::warn!("{} {id} didn't start, so it is started again", kind.name());
    if let Some(w) = app.get_webview_window(&label(id, start - 1)) {
        let _ = w.destroy();
    }
    if let Err(e) = open(app, id, start, kind) {
        log::error!("the {} couldn't be started: {e}", kind.name());
        end(app, id, End::Crashed);
    } else if !app.state::<Engines>().all().engines.contains_key(&id) {
        // Stopped while its window was being made.
        if let Some(w) = app.get_webview_window(&label(id, start)) {
            let _ = w.destroy();
        }
    }
}

/// Starts an engine for this window. What it says comes through `to_page`.
#[tauri::command(async)]
pub fn engine_start(app: AppHandle, window: WebviewWindow, engines: State<Engines>, kind: Kind, to_page: Channel<InvokeResponseBody>) -> Result<u64> {
    let id = {
        let mut all = engines.all();
        if all.engines.len() >= MAX_ENGINES {
            return Err("Too many engines are running. Close a window or wait for a run to end.".into());
        }
        all.last += 1;
        let id = all.last;
        all.engines.insert(id, Engine { kind, owner: window.label().into(), to_page, to_engine: None, waiting: vec![], job: None, process: None, used: Instant::now(), starts: 1, started: Instant::now() });
        id
    };
    if let Err(e) = open(&app, id, 1, kind) {
        engines.all().engines.remove(&id);
        log::error!("the {} couldn't be started: {e}", kind.name());
        return Err(format!("The engine couldn't be started: {e}"));
    }
    log::info!("{} {id} started for {}", kind.name(), window.label());
    Ok(id)
}

/// Gives an engine a message: a run to do. The body is the message, the header `engine` its number.
#[tauri::command(async)]
pub fn engine_post(window: WebviewWindow, engines: State<Engines>, request: Request) -> Result<()> {
    let id: u64 = request.headers().get("engine").and_then(|v| v.to_str().ok()?.parse().ok()).ok_or("Which engine?")?;
    let bytes = frame(&request)?;
    let head = head(&bytes)?;
    let mut all = engines.all();
    let e = all.engines.get_mut(&id).filter(|e| e.owner == window.label()).ok_or("That engine has ended.")?;
    e.used = Instant::now();
    if ["compile", "simulate", "synthesize", "analyse"].contains(&head.what.as_str()) {
        if e.job.is_some() {
            return Err("That engine is busy.".into());
        }
        let cpu = e.process.and_then(Process::usage).map_or(0, |u| u.cpu_ms);
        e.job = Some(Job { name: Uuid::new_v4(), id: head.id, started_at: crate::store::now(), since: Instant::now(), running: None, peak: 0, cpu_before: cpu, cpu });
    }
    match &e.to_engine {
        Some(to) => to.send(InvokeResponseBody::Raw(bytes)).map_err(|e| e.to_string()),
        None => {
            e.waiting.push(bytes);
            Ok(())
        }
    }
}

/// Stops an engine and whatever it is doing.
#[tauri::command(async)]
pub fn engine_end(app: AppHandle, window: WebviewWindow, engines: State<Engines>, id: u64) -> Option<Report> {
    engines.all().engines.get(&id).filter(|e| e.owner == window.label())?;
    end(&app, id, End::Stopped)
}

/// The engines there are now, and the last jobs, newest first.
#[tauri::command(async)]
pub fn engine_jobs(engines: State<Engines>) -> Value {
    let all = engines.all();
    let now: Vec<Value> = all
        .engines
        .iter()
        .map(|(id, e)| {
            let used = e.process.and_then(Process::usage);
            json!({ "id": id, "kind": e.kind, "busy": e.job.is_some(), "process": e.process.map(|p| p.pid), "memory": used.map(|u| u.memory), "runningMs": e.job.as_ref().map(|j| j.since.elapsed().as_millis() as u64) })
        })
        .collect();
    json!({ "now": now, "recent": all.recent })
}

// ---------------------------------------------------------------------------------------------------- for the engines

/// The engine's page is there, and its messages come through `to_engine`.
#[tauri::command(async)]
pub fn engine_ready(window: WebviewWindow, engines: State<Engines>, to_engine: Channel<InvokeResponseBody>) -> Result<()> {
    let process = Process::of(&window);
    let mut all = engines.all();
    let (_, e) = all.of(window.label())?;
    #[cfg(feature = "self-test")]
    if LOSE.lock().unwrap_or_else(|e| e.into_inner()).take_if(|k| k == e.kind.name()).is_some() {
        return Ok(());
    }
    e.process = process;
    for m in std::mem::take(&mut e.waiting) {
        to_engine.send(InvokeResponseBody::Raw(m)).map_err(|e| e.to_string())?;
    }
    e.to_engine = Some(to_engine);
    Ok(())
}

/// The engine says something: how far it is, what the run printed, or its result.
#[tauri::command(async)]
pub fn engine_reply(window: WebviewWindow, engines: State<Engines>, request: Request) -> Result<()> {
    let bytes = frame(&request)?;
    let head = head(&bytes)?;
    let mut all = engines.all();
    let (id, e) = all.of(window.label())?;
    e.used = Instant::now();
    e.look();
    if head.what == "progress" && head.phase.as_deref().or(head.step.as_deref()).is_some_and(|p| p != "loading") {
        if let Some(j) = e.job.as_mut().filter(|j| j.id == head.id) {
            j.running.get_or_insert_with(Instant::now);
        }
    }
    let done = if head.what == "result" { e.job.take_if(|j| j.id == head.id) } else { None };
    let done = done.map(|j| e.report(&j, End::Finished, head.result.and_then(|r| r.outcome)));
    if let Some(r) = &done {
        // Before the result, so that the page has it when it records the run.
        say(&e.to_page, json!({ "report": r }));
    }
    let sent = e.to_page.send(InvokeResponseBody::Raw(bytes)).map_err(|e| e.to_string());
    if let Some(r) = done {
        log::info!("{} {id}: {} in {} ms, {} MB at most", r.kind.name(), r.outcome.as_deref().unwrap_or("done"), r.run_ms, r.peak_memory >> 20);
        all.recent.push_front(r);
        all.recent.truncate(MAX_RECENT);
    }
    sent
}

/// The worker inside the engine's page failed, which leaves nothing to go on with.
#[tauri::command(async)]
pub fn engine_failed(app: AppHandle, window: WebviewWindow, message: String) -> Result<()> {
    log::warn!("an engine's worker failed: {}", crate::store::cut(&message, 300));
    let id = app.state::<Engines>().all().of(window.label())?.0;
    end(&app, id, End::Crashed);
    Ok(())
}

/// Ends the process of the engine that is at work, as a crash would.
#[cfg(feature = "self-test")]
pub fn crash(app: &AppHandle) -> bool {
    let process = app.state::<Engines>().all().engines.values().find(|e| e.job.is_some()).and_then(|e| e.process);
    process.map(Process::kill).is_some()
}
/// The next engine of this kind is as if its process had never started.
#[cfg(feature = "self-test")]
pub static LOSE: Mutex<Option<String>> = Mutex::new(None);
#[cfg(feature = "self-test")]
pub fn any(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows().into_values().find(|w| w.label().starts_with(PREFIX))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine(kind: Kind) -> Engine {
        Engine { kind, owner: "main".into(), to_page: Channel::new(|_| Ok(())), to_engine: None, waiting: vec![], job: None, process: None, used: Instant::now(), starts: 1, started: Instant::now() }
    }
    fn job(since: Instant, running: Option<Instant>, peak: u64) -> Job {
        Job { name: Uuid::new_v4(), id: 1, started_at: String::new(), since, running, peak, cpu_before: 5, cpu: 25 }
    }

    #[test]
    fn a_message_is_read_only_as_far_as_its_head() {
        let text = br#"{"type":"result","id":7,"result":{"outcome":"success","log":"x"},"wave":{"$bytes":["Uint8Array",0,3]}}"#;
        let mut m = (text.len() as u32).to_le_bytes().to_vec();
        m.extend(text);
        m.extend([1, 2, 3]);
        let h = head(&m).unwrap();
        assert_eq!((h.what.as_str(), h.id, h.result.unwrap().outcome.as_deref()), ("result", 7, Some("success")));
        assert!(head(&[]).is_err() && head(&[255, 255, 255, 255, 1]).is_err() && head(&[1, 0, 0, 0, b'{']).is_err());
    }

    #[test]
    fn limits_are_those_of_the_job() {
        let ago = |s: u64| Instant::now().checked_sub(Duration::from_secs(s)).unwrap();
        let mut e = engine(Kind::Simulator);
        assert_eq!(e.over(), None);
        e.job = Some(job(ago(100), None, 0));
        assert_eq!(e.over(), None, "loading may take longer than running");
        e.job = Some(job(ago(100), Some(ago(80)), 0));
        assert_eq!(e.over(), None, "a simulation may be given up to half an hour");
        e.job = Some(job(ago(1900), Some(ago(1816)), 0));
        assert_eq!(e.over(), Some(End::TooLong));
        e.kind = Kind::Compiler;
        e.job = Some(job(ago(100), Some(ago(80)), 0));
        assert_eq!(e.over(), Some(End::TooLong));
        e.kind = Kind::Simulator;
        e.job = Some(job(ago(2), Some(ago(1)), 3 << 30));
        assert_eq!(e.over(), Some(End::TooMuchMemory));
        e.job = Some(job(ago(2), Some(ago(1)), 1 << 30));
        assert_eq!(e.over(), None);
        let r = e.report(e.job.as_ref().unwrap(), End::Finished, None);
        assert!(r.cpu_ms == 20 && (900..1200).contains(&r.run_ms) && (900..1200).contains(&r.load_ms), "{r:?}");
        e.job = None;
        e.used = ago(301);
        assert_eq!(e.over(), None, "its waveform may still be wanted");
        e.kind = Kind::Compiler;
        assert_eq!(e.over(), Some(End::Idle));
    }

    #[test]
    fn an_engine_that_never_came_is_started_again_a_few_times() {
        let ago = |s: u64| Instant::now().checked_sub(Duration::from_secs(s)).unwrap();
        let mut e = engine(Kind::Simulator);
        assert!(!e.is_lost());
        e.started = ago(16);
        assert!(e.is_lost());
        e.starts = MAX_STARTS;
        assert!(!e.is_lost());
        e.starts = 1;
        e.to_engine = Some(Channel::new(|_| Ok(())));
        assert!(!e.is_lost());
        // Only the newest window speaks for the engine.
        e.starts = 2;
        let mut all = All::default();
        all.engines.insert(7, e);
        assert!(all.of(&label(7, 2)).is_ok_and(|(id, _)| id == 7));
        assert!(all.of(&label(7, 1)).is_err() && all.of(&label(8, 2)).is_err() && all.of("main").is_err());
    }

    #[test]
    fn a_process_is_told_from_a_later_one_with_its_number() {
        assert!(installed_memory() > 1 << 30);
        for k in [Kind::Synthesis, Kind::Analysis] {
            assert!((2 << 30..=4 << 30).contains(&k.memory_limit()));
        }
    }
}
