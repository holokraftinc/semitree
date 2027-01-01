//! Brings a sign-in back from the person's browser: a listener on this Mac's own loopback address (RFC 8252, section 7.3),
//! open only while a sign-in is running and only to the one address made for it.
use super::{random, Failure, Result, Secret};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri::Url;

/// How long a sign-in may take in the browser.
pub const WAIT: Duration = Duration::from_secs(5 * 60);
const MAX_REQUEST: u64 = 16 * 1024;

pub struct Callback {
    listener: TcpListener,
    host: String,
    /// One-time and unguessable: a request without it is not this sign-in's.
    path: String,
}

impl Callback {
    pub fn open() -> Result<Self> {
        let failed = |_| Failure::new("local", "This Mac couldn't open a way back from the browser. Try again.");
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(failed)?;
        listener.set_nonblocking(true).map_err(failed)?;
        let host = listener.local_addr().map_err(failed)?.to_string();
        Ok(Self { listener, host, path: format!("/callback/{}", random(32)?) })
    }

    pub fn address(&self) -> String {
        format!("http://{}{}", self.host, self.path)
    }

    /// Waits for the browser and answers with the one-time code. The listener closes when this returns, whatever happened.
    pub fn wait(self, cancelled: &AtomicBool, limit: Duration) -> Result<Secret> {
        let end = Instant::now() + limit;
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err(Failure::new("cancelled", "Sign-in was cancelled."));
            }
            if Instant::now() > end {
                return Err(Failure::new("browser_timeout", "The browser didn't come back in time. Start again, and finish signing in there within five minutes."));
            }
            match self.listener.accept() {
                Ok((stream, from)) if from.ip().is_loopback() => {
                    if let Some(result) = self.serve(stream) {
                        return result;
                    }
                }
                Ok(_) => {}
                Err(_) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    }

    /// None if the request wasn't the sign-in coming back.
    fn serve(&self, mut stream: TcpStream) -> Option<Result<Secret>> {
        // A browser may open a connection and send nothing; it must not hold up the real one for long.
        stream.set_nonblocking(false).ok()?;
        stream.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
        stream.set_write_timeout(Some(Duration::from_secs(2))).ok()?;
        let mut lines = BufReader::new((&stream).take(MAX_REQUEST)).lines().map_while(|l| l.ok());
        let first = lines.next()?;
        let host = lines.take_while(|l| !l.is_empty()).find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("host")).map(|(_, v)| v.trim().to_owned()));
        let result = self.read(&first, host.as_deref());
        let (status, title, text) = match &result {
            Some(Ok(_)) => ("200 OK", "Back to Semitree Chip Lab", "You can close this tab and go back to the app. It finishes signing you in."),
            Some(Err(_)) => ("200 OK", "Sign-in didn't finish", "Go back to Semitree Chip Lab to try again. You can close this tab."),
            None => ("404 Not Found", "Nothing here", "This address belongs to Semitree Chip Lab."),
        };
        let page = format!(
            "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{title}</title>\
             <style>:root{{color-scheme:light dark}}body{{font:16px/1.5 -apple-system,sans-serif;max-width:26rem;margin:20vh auto;padding:0 1rem;text-align:center}}</style>\
             <h1>{title}</h1><p>{text}</p><script>history.replaceState(null,'','/')</script></html>"
        );
        let _ = write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
             X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'\r\n\r\n{page}",
            page.len()
        );
        result
    }

    fn read(&self, request: &str, host: Option<&str>) -> Option<Result<Secret>> {
        // Another name for this address would mean that a web page is asking (DNS rebinding).
        if host != Some(self.host.as_str()) {
            return None;
        }
        let target = request.strip_prefix("GET ")?.split(' ').next()?;
        let url = Url::parse(&format!("http://{}{target}", self.host)).ok()?;
        if !same(url.path(), &self.path) {
            return None;
        }
        let value = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned()).filter(|v| !v.is_empty());
        if let Some(code) = value("code").filter(|c| c.len() <= 512) {
            return Some(Ok(Secret::new(code)));
        }
        let code = value("error").unwrap_or_else(|| "unknown".into());
        let code = value("error_code").filter(|_| code != "access_denied").unwrap_or(code);
        let short = |s: String| s.chars().filter(|c| !c.is_control()).take(200).collect::<String>();
        Some(Err(Failure::new(&short(code), short(value("error_description").unwrap_or_default()))))
    }
}

/// Compares without stopping at the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(host: &str, path: &str, host_header: &str) -> String {
        let mut s = TcpStream::connect(host).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: {host_header}\r\n\r\n").unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn only_the_address_of_this_sign_in_is_answered() {
        let c = Callback::open().unwrap();
        let (host, path) = (c.host.clone(), c.path.clone());
        assert!(host.starts_with("127.0.0.1:"));
        let wait = std::thread::spawn(move || c.wait(&AtomicBool::new(false), Duration::from_secs(20)));
        let idle = TcpStream::connect(&host).unwrap();
        assert!(ask(&host, "/callback/other?code=stolen", &host).starts_with("HTTP/1.1 404"));
        assert!(ask(&host, "/?code=stolen", &host).starts_with("HTTP/1.1 404"));
        assert!(ask(&host, &format!("{path}?code=stolen"), "evil.example").starts_with("HTTP/1.1 404"));
        let page = ask(&host, &format!("{path}?code=one-time"), &host);
        assert!(page.starts_with("HTTP/1.1 200") && !page.contains("one-time") && page.contains("no-store"));
        assert_eq!(wait.join().unwrap().ok().unwrap().expose(), "one-time");
        drop(idle);
        assert!(TcpStream::connect(&host).is_err(), "still listening");
    }

    #[test]
    fn a_refusal_a_cancel_and_a_timeout_end_it() {
        let c = Callback::open().unwrap();
        let (host, path) = (c.host.clone(), c.path.clone());
        let wait = std::thread::spawn(move || c.wait(&AtomicBool::new(false), Duration::from_secs(20)));
        ask(&host, &format!("{path}?error=access_denied&error_description=The+user+denied"), &host);
        assert_eq!(wait.join().unwrap().err().unwrap(), Failure::new("access_denied", "The user denied"));
        assert_eq!(Callback::open().unwrap().wait(&AtomicBool::new(true), WAIT).err().unwrap().code, "cancelled");
        assert_eq!(Callback::open().unwrap().wait(&AtomicBool::new(false), Duration::ZERO).err().unwrap().code, "browser_timeout");
    }
}
