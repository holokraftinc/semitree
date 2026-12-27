//! Large source files, kept as objects in the account's private storage. They are sent with the resumable protocol (TUS
//! 1.0.0, which Supabase Storage speaks): after an interruption the server is asked how much it has, and the rest is sent.
use crate::account::{cloud::Cloud, Failure, Secret};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::time::Duration;
use tauri::Url;
use ureq::{
    http::{Response, StatusCode},
    Body,
};

type Result<T> = std::result::Result<T, Failure>;

const BUCKET: &str = "chip-lab-sources";
/// Supabase takes parts of exactly this size, and a last one of the rest.
const PART: usize = 6 * 1024 * 1024;
/// For one part, on a slow connection.
const PATIENCE: Duration = Duration::from_secs(300);
/// The bucket takes no larger object.
const MOST: u64 = 10 * 1024 * 1024;

fn sent(r: std::result::Result<Response<Body>, ureq::Error>) -> Result<Response<Body>> {
    r.map_err(|_| Failure::new("network", "Semitree couldn't be reached. Check your internet connection and try again."))
}
fn refused(mut r: Response<Body>) -> Failure {
    let status = r.status().as_u16();
    let text = r.body_mut().with_config().limit(4096).read_to_string().unwrap_or_default();
    log::warn!("storage answered {status}");
    let over = status == 403 && text.contains("row-level security");
    Failure { code: if over { "storage_refused".into() } else { "storage".into() }, message: if over { "The account didn't take a large file: its storage is full, or the project is in the trash.".into() } else { "The account's storage didn't take a file.".into() }, status: Some(status) }
}

/// How far an upload has come. `url` is kept by the caller between the steps, so it survives the end of the app.
pub enum Step {
    /// The upload has this address now.
    At(String),
    Done,
}

/// The address an upload is continued at, if it is one of this account's service: a token is sent there.
fn own(cloud: &Cloud, url: &str) -> Option<Url> {
    let there = Url::parse(url).ok()?;
    let here = cloud.address("/storage/v1/upload/resumable/");
    (there.origin() == here.origin() && there.path().starts_with(here.path())).then_some(there)
}

/// Does the next thing for this upload: starts it, or sends what the server doesn't have yet.
pub fn step(cloud: &Cloud, token: &Secret, path: &str, bytes: &[u8], url: Option<&str>) -> Result<Step> {
    let [key, bearer] = cloud.headers(token);
    let Some(url) = url.and_then(|u| own(cloud, u)) else {
        let meta = [("bucketName", BUCKET), ("objectName", path), ("contentType", "application/octet-stream"), ("cacheControl", "3600")].map(|(k, v)| format!("{k} {}", STANDARD.encode(v))).join(",");
        let r = sent(
            cloud.agent().post(cloud.address("/storage/v1/upload/resumable").as_str()).header(key.0, &key.1).header(bearer.0, &bearer.1).header("Tus-Resumable", "1.0.0")
                .header("Upload-Length", bytes.len().to_string()).header("Upload-Metadata", meta).header("x-upsert", "false").send_empty(),
        )?;
        return match r.status() {
            StatusCode::CREATED => {
                let at = r.headers().get("location").and_then(|v| v.to_str().ok()).and_then(|l| cloud.address("/storage/v1/upload/resumable").join(l).ok());
                at.filter(|u| own(cloud, u.as_str()).is_some()).map(|u| Step::At(u.into())).ok_or_else(|| Failure::new("storage", "The account's storage gave no address for an upload."))
            }
            // The whole object is there: the last part's answer was lost. The commit compares its size.
            StatusCode::CONFLICT => Ok(Step::Done),
            _ => Err(refused(r)),
        };
    };
    let r = sent(cloud.agent().head(url.as_str()).header(key.0, &key.1).header(bearer.0, &bearer.1).header("Tus-Resumable", "1.0.0").call())?;
    let mut at = match r.status() {
        s if s.is_success() => r.headers().get("upload-offset").and_then(|v| v.to_str().ok()?.parse::<usize>().ok()).filter(|n| *n <= bytes.len()).ok_or_else(|| Failure::new("storage", "The account's storage lost its place in an upload."))?,
        // The address is good for a day. The upload starts again, or turns out to be complete.
        StatusCode::NOT_FOUND | StatusCode::GONE | StatusCode::BAD_REQUEST => return step(cloud, token, path, bytes, None),
        _ => return Err(refused(r)),
    };
    while at < bytes.len() {
        let part = &bytes[at..(at + PART).min(bytes.len())];
        let r = sent(
            cloud.agent().patch(url.as_str()).header(key.0, &key.1).header(bearer.0, &bearer.1).header("Tus-Resumable", "1.0.0").header("Upload-Offset", at.to_string())
                .content_type("application/offset+octet-stream").config().timeout_global(Some(PATIENCE)).build().send(part),
        )?;
        if !r.status().is_success() {
            return Err(refused(r));
        }
        at += part.len();
    }
    Ok(Step::Done)
}

pub fn download(cloud: &Cloud, token: &Secret, path: &str) -> Result<Vec<u8>> {
    let [key, bearer] = cloud.headers(token);
    let mut r = sent(cloud.agent().get(cloud.address(&format!("/storage/v1/object/authenticated/{BUCKET}/{path}")).as_str()).header(key.0, &key.1).header(bearer.0, &bearer.1).config().timeout_global(Some(PATIENCE)).build().call())?;
    if !r.status().is_success() {
        return Err(refused(r));
    }
    r.body_mut().with_config().limit(MOST).read_to_vec().map_err(|_| Failure::new("network", "A download was cut off."))
}

/// Stores one small object whole. One that is there already was sent before, and only the answer was lost: names hold the
/// run's own id, and a run never changes.
pub fn put(cloud: &Cloud, token: &Secret, bucket: &str, name: &str, kind: &str, bytes: &[u8]) -> Result<()> {
    let [key, bearer] = cloud.headers(token);
    let mut r = sent(
        cloud.agent().post(cloud.address(&format!("/storage/v1/object/{bucket}/{name}")).as_str()).header(key.0, &key.1).header(bearer.0, &bearer.1).header("x-upsert", "false").content_type(kind)
            .config().timeout_global(Some(PATIENCE)).build().send(bytes),
    )?;
    if r.status().is_success() || r.status() == StatusCode::CONFLICT {
        return Ok(());
    }
    if r.status() == StatusCode::BAD_REQUEST {
        // Supabase says it like this, with the number inside.
        let text = r.body_mut().with_config().limit(4096).read_to_string().unwrap_or_default();
        return if text.contains("Duplicate") || text.contains("already exists") { Ok(()) } else { Err(Failure { code: "storage".into(), message: "The account's storage didn't take the result.".into(), status: Some(400) }) };
    }
    Err(refused(r))
}

pub fn remove(cloud: &Cloud, token: &Secret, bucket: &str, names: &[&str]) -> Result<()> {
    let [key, bearer] = cloud.headers(token);
    let r = sent(cloud.agent().delete(cloud.address(&format!("/storage/v1/object/{bucket}")).as_str()).header(key.0, &key.1).header(bearer.0, &bearer.1).force_send_body().send_json(serde_json::json!({ "prefixes": names })))?;
    if r.status().is_success() { Ok(()) } else { Err(refused(r)) }
}
