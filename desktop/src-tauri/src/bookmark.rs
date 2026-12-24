//! Remembers a folder the person chose so that it is found again after it was moved or renamed, and so that access to it
//! lasts between launches (macOS bookmarks). A bookmark names one folder and gives no access to anything around it.
use std::path::{Path, PathBuf};

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use objc2_foundation::{NSData, NSString, NSURLBookmarkCreationOptions as Make, NSURLBookmarkResolutionOptions as Find, NSURL};
    use std::{collections::HashSet, sync::Mutex};

    /// Folders whose access was begun. It lasts until the app ends.
    static OPEN: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

    pub fn make(folder: &Path) -> Option<Vec<u8>> {
        let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(folder.to_str()?), true);
        // Security-scoped first: that is the kind a sandboxed build of the app needs. A build without the sandbox may be
        // refused it, and then an ordinary bookmark does the same work.
        [Make::WithSecurityScope, Make::empty()]
            .into_iter()
            .find_map(|o| url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(o, None, None).ok())
            .map(|d| d.to_vec())
    }

    pub fn folder(bookmark: &[u8]) -> Option<PathBuf> {
        let data = NSData::with_bytes(bookmark);
        // Never mounts a disk or shows a window by itself.
        let quiet = Find::WithoutUI | Find::WithoutMounting;
        let url = [Find::WithSecurityScope | quiet, quiet]
            .into_iter()
            // SAFETY: a null "is stale" is allowed; the path found is stored again by the caller.
            .find_map(|o| unsafe { NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(&data, o, None, std::ptr::null_mut()) }.ok())?;
        let path = PathBuf::from(url.path()?.to_string());
        let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
        if open.get_or_insert_default().insert(path.clone()) {
            // SAFETY: balanced by the end of the app, as OPEN says. False only means that nothing had to be begun.
            unsafe { url.startAccessingSecurityScopedResource() };
        }
        Some(path)
    }
}

/// Nothing elsewhere: other systems are for development only.
pub fn make(folder: &Path) -> Option<Vec<u8>> {
    #[cfg(target_os = "macos")]
    return mac::make(folder);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = folder;
        None
    }
}

/// The folder a bookmark names, wherever it is now. One in the Trash counts as gone.
pub fn folder(bookmark: &[u8]) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    return mac::folder(bookmark).filter(|f| f.is_dir() && !f.components().any(|c| c.as_os_str() == ".Trash" || c.as_os_str() == ".Trashes"));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bookmark;
        None
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn a_moved_folder_is_found_again() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("before")).unwrap();
        let b = make(&root.join("before")).expect("a bookmark");
        assert_eq!(folder(&b).unwrap().canonicalize().unwrap(), root.join("before"));
        std::fs::create_dir(root.join("inner")).unwrap();
        std::fs::rename(root.join("before"), root.join("inner/after")).unwrap();
        assert_eq!(folder(&b).unwrap().canonicalize().unwrap(), root.join("inner/after"));
    }
}
