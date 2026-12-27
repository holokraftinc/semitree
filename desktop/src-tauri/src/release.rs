//! Which build this is. The channel, the build number and the updater's public key are put in when the app is built
//! (desktop/release.mjs); a build made without them is a test build, which never updates itself.

/// "test": made for trying things out, "beta": for invited testers, "stable": for everyone.
pub const CHANNEL: &str = match option_env!("SEMITREE_CHANNEL") {
    Some(c) => c,
    None => "test",
};
pub const BUILD: &str = match option_env!("SEMITREE_BUILD") {
    Some(b) => b,
    None => "0",
};
/// Where people find the installers, for an update by hand.
pub const DOWNLOAD_PAGE: &str = "https://semitree.in/chip-lab/mac/";

/// The public half of the updater's key pair. The private half signs the packages, and is never in the repository.
pub fn updater_key() -> Option<String> {
    #[cfg(feature = "self-test")]
    if let Ok(key) = std::env::var("SEMITREE_TEST_UPDATES_KEY") {
        return Some(key);
    }
    option_env!("SEMITREE_UPDATER_PUBKEY").filter(|k| !k.trim().is_empty()).map(|k| k.trim().to_owned())
}

/// The list of the channel's newest release. A test build has none.
pub fn updates_address() -> Option<String> {
    #[cfg(feature = "self-test")]
    if let Ok(url) = std::env::var("SEMITREE_TEST_UPDATES_URL") {
        return Some(url);
    }
    ["beta", "stable"].contains(&CHANNEL).then(|| format!("https://semitree.in/downloads/chip-lab-mac/{CHANNEL}/latest.json"))
}

/// A value of the system by its name, such as kern.osproductversion.
#[cfg(target_os = "macos")]
pub fn system_value(name: &str) -> Option<String> {
    let name = std::ffi::CString::new(name).ok()?;
    let mut bytes = [0u8; 128];
    let mut len = bytes.len();
    // SAFETY: a plain system call that writes at most `len` bytes and says how many it wrote.
    let done = unsafe { libc::sysctlbyname(name.as_ptr(), bytes.as_mut_ptr().cast(), &raw mut len, std::ptr::null_mut(), 0) };
    (done == 0).then(|| String::from_utf8_lossy(&bytes[..len]).trim_end_matches('\0').to_owned())
}
#[cfg(not(target_os = "macos"))]
pub fn system_value(name: &str) -> Option<String> {
    std::fs::read_to_string("/proc/sys/kernel/osrelease").ok().filter(|_| name == "kern.osproductversion").map(|v| v.trim().to_owned())
}

/// "macOS 15.7.2", and whether the Intel app runs on Apple silicon through Rosetta.
pub fn system() -> String {
    let name = if cfg!(target_os = "macos") { "macOS" } else { std::env::consts::OS };
    format!("{name} {}", system_value("kern.osproductversion").unwrap_or_else(|| "(version not known)".into()))
}
#[cfg(target_os = "macos")]
pub fn is_translated() -> bool {
    let (mut on, mut len) = (0i32, size_of::<i32>());
    // SAFETY: writes one int. The name isn't known on an Intel Mac, and `on` stays 0.
    unsafe { libc::sysctlbyname(c"sysctl.proc_translated".as_ptr(), (&raw mut on).cast(), &raw mut len, std::ptr::null_mut(), 0) };
    on == 1
}
#[cfg(not(target_os = "macos"))]
pub fn is_translated() -> bool {
    false
}
