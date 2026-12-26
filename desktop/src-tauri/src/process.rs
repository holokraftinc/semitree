//! What macOS tells about an engine's process, and ending it. An engine's process is WebKit's own (com.apple.WebKit.WebContent): macOS starts it in
//! Apple's sandbox for web pages, apart from the app's process and from the windows' processes.
use tauri::WebviewWindow;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Process {
    pub pid: i32,
    /// When it started, in the system's own units: a number that is used again belongs to another process.
    started: u64,
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Usage {
    /// Bytes in use now, as Activity Monitor counts them.
    pub memory: u64,
    pub cpu_ms: u64,
    started: u64,
}

impl Process {
    /// The process that runs a window's page. None if the system doesn't say.
    pub fn of(window: &WebviewWindow) -> Option<Self> {
        let pid = system::page_process(window)?;
        Some(Self { pid, started: system::usage(pid)?.started })
    }
    /// None once it has ended.
    pub fn usage(self) -> Option<Usage> {
        system::usage(self.pid).filter(|u| u.started == self.started)
    }
    pub fn kill(self) {
        if self.usage().is_some() {
            // SAFETY: a plain system call; the process is this user's own.
            unsafe { libc::kill(self.pid, libc::SIGKILL) };
        }
    }
}

/// The computer's memory, in bytes.
pub fn installed_memory() -> u64 {
    // SAFETY: plain system calls.
    let (pages, size) = unsafe { (libc::sysconf(libc::_SC_PHYS_PAGES), libc::sysconf(libc::_SC_PAGESIZE)) };
    if pages > 0 && size > 0 { pages as u64 * size as u64 } else { 8 << 30 }
}

#[cfg(target_os = "macos")]
mod system {
    use super::Usage;
    use objc2::{msg_send, runtime::AnyObject, sel};
    use std::time::Duration;
    use tauri::WebviewWindow;

    pub fn page_process(window: &WebviewWindow) -> Option<i32> {
        let (tell, told) = std::sync::mpsc::channel();
        window
            .with_webview(move |view| {
                // SAFETY: a live WKWebView, on the main thread. WebKit has no public name for this, so it is asked for first.
                let pid = unsafe {
                    let view: &AnyObject = &*view.inner().cast();
                    let known: bool = msg_send![view, respondsToSelector: sel!(_webProcessIdentifier)];
                    if known { msg_send![view, _webProcessIdentifier] } else { 0i32 }
                };
                let _ = tell.send(pid);
            })
            .ok()?;
        told.recv_timeout(Duration::from_secs(5)).ok().filter(|pid| *pid > 1)
    }

    pub fn usage(pid: i32) -> Option<Usage> {
        // SAFETY: macOS fills the structure for this version of the call, or answers with an error.
        unsafe {
            let mut u: libc::rusage_info_v4 = std::mem::zeroed();
            if libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V4, (&raw mut u).cast()) != 0 {
                return None;
            }
            let mut base = Timebase { numer: 0, denom: 0 };
            mach_timebase_info(&raw mut base);
            let ticks = u128::from(u.ri_user_time + u.ri_system_time);
            let cpu_ms = ticks * u128::from(base.numer) / u128::from(base.denom.max(1)) / 1_000_000;
            Some(Usage { memory: u.ri_phys_footprint, cpu_ms: cpu_ms as u64, started: u.ri_proc_start_abstime })
        }
    }

    #[repr(C)]
    struct Timebase {
        numer: u32,
        denom: u32,
    }
    extern "C" {
        fn mach_timebase_info(info: *mut Timebase) -> i32;
    }
}

/// Linux is only where the app is developed. WebKitGTK doesn't say which process is a page's, so the newest one is taken.
#[cfg(not(target_os = "macos"))]
mod system {
    use super::Usage;
    use tauri::WebviewWindow;

    fn stat(pid: i32) -> Option<(String, Vec<u64>)> {
        let text = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
        let (head, rest) = text.rsplit_once(')')?;
        if rest.trim_start().starts_with('Z') {
            return None;
        }
        Some((head.split_once('(')?.1.into(), rest.split_whitespace().map(|n| n.parse().unwrap_or(0)).collect()))
    }
    pub fn page_process(_: &WebviewWindow) -> Option<i32> {
        let pids = std::fs::read_dir("/proc").ok()?.flatten().filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok());
        pids.filter(|p| stat(*p).is_some_and(|(name, _)| name.starts_with("WebKitWebProces"))).max()
    }
    pub fn usage(pid: i32) -> Option<Usage> {
        let (_, n) = stat(pid)?;
        Some(Usage { memory: n.get(21)? * 4096, cpu_ms: (n.get(11)? + n.get(12)?) * 10, started: *n.get(19)? })
    }
}
