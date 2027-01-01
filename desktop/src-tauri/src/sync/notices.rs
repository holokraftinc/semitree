//! Listens to the account's own topic of Supabase Realtime ("chip-lab:<user id>", private: the database lets only its owner
//! in). A notice says that a project changed on another device. Nothing depends on it: a notice may be lost, the connection
//! may be down for days, and the regular comparison of revisions (mod.rs) finds the same changes, only later.
use super::{Nudge, Sync};
use crate::account::{cloud::Cloud, health::Part, Failure, Secret, Session};
use rustls::{pki_types::ServerName, ClientConfig, ClientConnection, StreamOwned};
use rustls_platform_verifier::ConfigVerifierExt;
use serde_json::{json, Value};
use std::{
    io::{self, Read, Write},
    net::{TcpStream, ToSocketAddrs},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tungstenite::{client::IntoClientRequest, protocol::WebSocketConfig, Message, WebSocket};

/// The service closes a connection that says nothing for a minute.
const HEARTBEAT: Duration = Duration::from_secs(25);
/// How long a read waits before the rest is looked after.
const TICK: Duration = Duration::from_secs(5);
/// A notice is a few hundred bytes.
const MOST: usize = 64 * 1024;

enum Line {
    Tls(Box<StreamOwned<ClientConnection, TcpStream>>),
    /// Only to the test server on this machine (cloud.rs allows no other).
    Plain(TcpStream),
}
impl Read for Line {
    fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Tls(s) => s.read(b),
            Self::Plain(s) => s.read(b),
        }
    }
}
impl Write for Line {
    fn write(&mut self, b: &[u8]) -> io::Result<usize> {
        match self {
            Self::Tls(s) => s.write(b),
            Self::Plain(s) => s.write(b),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        match self {
            Self::Tls(s) => s.flush(),
            Self::Plain(s) => s.flush(),
        }
    }
}

type Socket = WebSocket<Line>;

fn cut_off() -> Failure {
    Failure::new("network", "The connection for notices ended.")
}

fn connect(cloud: &Cloud) -> Result<Socket, Failure> {
    let mut url = cloud.address("/realtime/v1/websocket");
    let tls = url.scheme() == "https";
    let host = url.host_str().unwrap_or_default().to_owned();
    let port = url.port_or_known_default().unwrap_or(443);
    // The public key, as the website sends it. The person's token goes into the messages, not into the address.
    url.query_pairs_mut().append_pair("apikey", &cloud.headers(&Secret::new(""))[0].1).append_pair("vsn", "1.0.0");
    let _ = url.set_scheme(if tls { "wss" } else { "ws" });
    let to = (host.as_str(), port).to_socket_addrs().map_err(|_| cut_off())?;
    let tcp = to.into_iter().find_map(|a| TcpStream::connect_timeout(&a, Duration::from_secs(8)).ok()).ok_or_else(cut_off)?;
    tcp.set_read_timeout(Some(Duration::from_secs(10))).and_then(|()| tcp.set_write_timeout(Some(Duration::from_secs(10)))).map_err(|_| cut_off())?;
    let timer = tcp.try_clone().map_err(|_| cut_off())?;
    let line = if tls {
        // The Mac's own trusted certificates, as for every other request.
        let config = ClientConfig::with_platform_verifier().map_err(|_| cut_off())?;
        let name = ServerName::try_from(host).map_err(|_| cut_off())?;
        Line::Tls(Box::new(StreamOwned::new(ClientConnection::new(Arc::new(config), name).map_err(|_| cut_off())?, tcp)))
    } else {
        Line::Plain(tcp)
    };
    let request = url.as_str().into_client_request().map_err(|_| cut_off())?;
    let limits = WebSocketConfig::default().max_message_size(Some(MOST)).max_frame_size(Some(MOST));
    let (socket, _) = tungstenite::client::client_with_config(request, line, Some(limits)).map_err(|_| cut_off())?;
    timer.set_read_timeout(Some(TICK)).map_err(|_| cut_off())?;
    Ok(socket)
}

fn say(socket: &mut Socket, topic: &str, event: &str, payload: Value, n: &mut u64) -> Result<(), Failure> {
    *n += 1;
    let text = json!({ "topic": topic, "event": event, "payload": payload, "ref": n.to_string(), "join_ref": "1" }).to_string();
    socket.send(Message::text(text)).map_err(|_| cut_off())
}

/// Stays connected until the connection ends or another account is used. `heard` gets the project ids (None: just connected,
/// so notices may have been missed).
pub(super) fn stay(session: &Session, mut heard: impl FnMut(Option<&str>)) -> Result<(), Failure> {
    let who = session.identity().ok_or_else(|| Failure::new("signed_out", "Sign in first."))?;
    let token = |a| session.ask(a, |_, t| Ok(t.clone()));
    let mut now = token(who.account)?;
    let mut socket = session.ask_of(Part::Notices, who.account, |cloud, _| connect(cloud))?;
    let topic = format!("realtime:chip-lab:{}", who.user);
    let mut n = 0;
    let join = json!({ "config": { "broadcast": { "ack": false, "self": false }, "presence": { "key": "" }, "postgres_changes": [], "private": true }, "access_token": now.expose() });
    say(&mut socket, &topic, "phx_join", join, &mut n)?;
    let mut beat = Instant::now();
    loop {
        match socket.read() {
            Ok(Message::Text(t)) => {
                let m: Value = serde_json::from_str(&t).unwrap_or_default();
                match (m["topic"] == topic.as_str(), m["event"].as_str().unwrap_or_default()) {
                    (true, "phx_reply") if m["ref"] == "1" => {
                        if m["payload"]["status"] != "ok" {
                            return Err(Failure::new("refused", "The account's notices can't be received."));
                        }
                        heard(None);
                    }
                    (true, "phx_error" | "phx_close") => return Err(cut_off()),
                    (true, "broadcast") if m["payload"]["event"] == "project_changed" => {
                        let p = &m["payload"]["payload"];
                        if p["device_id"] != who.device.to_string().as_str() {
                            heard(p["project_id"].as_str());
                        }
                    }
                    _ => {}
                }
            }
            Ok(Message::Close(_)) => return Err(cut_off()),
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(_) => return Err(cut_off()),
        }
        if session.identity().is_none_or(|i| i.account != who.account) {
            let _ = socket.close(None);
            return Ok(());
        }
        if beat.elapsed() >= HEARTBEAT {
            beat = Instant::now();
            say(&mut socket, "phoenix", "heartbeat", json!({}), &mut n)?;
            // The service lets nobody listen longer than their token is good for.
            let fresh = token(who.account)?;
            if fresh.expose() != now.expose() {
                say(&mut socket, &topic, "access_token", json!({ "access_token": fresh.expose() }), &mut n)?;
                now = fresh;
            }
        }
    }
}

pub(super) fn listen(app: AppHandle) {
    std::thread::spawn(move || {
        let mut wait = Duration::from_secs(5);
        loop {
            let session = app.state::<Session>();
            if session.is_online() {
                let since = Instant::now();
                match stay(&session, |_| app.state::<Sync>().nudge(Nudge::Look)) {
                    // Not offered by this account's database, or not allowed: the regular look does without.
                    Err(e) if e.code == "refused" => wait = Duration::from_secs(30 * 60),
                    _ if since.elapsed() > Duration::from_secs(60) => wait = Duration::from_secs(5),
                    _ => wait = (wait * 2).min(Duration::from_secs(5 * 60)),
                }
            }
            std::thread::sleep(if cfg!(feature = "self-test") { Duration::from_secs(1) } else if app.state::<Session>().is_online() { wait } else { TICK });
        }
    });
}
