use crate::util::*;
use argon2::{password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString}, Argon2};
use axum::body::Body;
use axum::extract::{Path as UrlPath, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, UnixStream};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Auth {
    user: String,
    hash: String,
    tokens: Vec<Token>,
    https_only: bool,
}
#[derive(Clone, Serialize)]
struct Token {
    id: String,
    used: i64,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum AnyToken {
    Old(String),
    New { id: String, used: i64 },
}
impl<'de> Deserialize<'de> for Token {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(match AnyToken::deserialize(d)? {
            AnyToken::Old(id) => Token { id, used: unix_ms() },
            AnyToken::New { id, used } => Token { id, used },
        })
    }
}
const DAY: i64 = 86_400_000;
const KEEP_DAYS: i64 = 30;
const IDLE: Duration = Duration::from_secs(30);
const BODY: Duration = Duration::from_secs(20);
#[derive(Clone, Copy)]
struct Secure(bool);
#[derive(Clone, Copy)]
struct Peer(IpAddr);
fn set_cookie(token: &str, secure: Secure, days: i64) -> String {
    let (name, extra) = if secure.0 { ("picams", "; Secure") } else { ("picam", "") };
    format!("{name}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{extra}", days * 86400)
}
struct Web {
    dir: PathBuf,
    run: PathBuf,
    helper: PathBuf,
    auth: Mutex<Auth>,
    tries: Mutex<Tries>,
    checking: Arc<tokio::sync::Mutex<()>>,
    https: AtomicBool,
    live_asked: Mutex<f64>,
    zips: Mutex<VecDeque<Zip>>,
    saving: Arc<AtomicUsize>,
}
#[derive(Default)]
struct Tries {
    by: HashMap<IpAddr, (u32, f64)>,
    all: f64,
}
impl Tries {
    const PLACES: usize = 256;
    const EACH: f64 = 10.0;
    const AT_ONCE: f64 = 20.0;
    fn ask(&mut self, who: IpAddr, now: f64) -> Result<u32, f64> {
        let (n, until) = self.by.get(&who).copied().unwrap_or_default();
        let wait = (until - now).max(self.all - now - Self::EACH * Self::AT_ONCE);
        if wait > 0.0 {
            return Err(wait.ceil());
        }
        if n == 0 && self.by.len() >= Self::PLACES {
            let first = self.by.iter().min_by(|a, b| a.1 .1.total_cmp(&b.1 .1)).map(|x| *x.0);
            first.map(|x| self.by.remove(&x));
        }
        let n = n + 1;
        self.by.insert(who, (n, if n >= 5 { now + (5u64 << (n - 5).min(6)) as f64 } else { 0.0 }));
        self.all = self.all.max(now) + Self::EACH;
        Ok(n)
    }
    fn good(&mut self, who: IpAddr) {
        self.by.remove(&who);
        self.all -= Self::EACH;
    }
}
struct Zip {
    id: String,
    name: String,
    files: Arc<Vec<crate::zip::Entry>>,
}
struct Counted<R>(R, Arc<AtomicUsize>);
impl<R> Counted<R> {
    fn new(r: R, n: &Arc<AtomicUsize>) -> Self {
        n.fetch_add(1, SeqCst);
        Self(r, n.clone())
    }
}
impl<R> Drop for Counted<R> {
    fn drop(&mut self) {
        self.1.fetch_sub(1, SeqCst);
    }
}
impl<R: tokio::io::AsyncRead + Unpin> tokio::io::AsyncRead for Counted<R> {
    fn poll_read(mut self: std::pin::Pin<&mut Self>, c: &mut std::task::Context<'_>, b: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.0).poll_read(c, b)
    }
}
type App = State<Arc<Web>>;

fn fail(code: StatusCode, msg: &str) -> Response {
    (code, Json(json!({"error": msg}))).into_response()
}
fn sha(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}
pub fn hash_password(p: &str) -> String {
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).expect("no random source");
    Argon2::default().hash_password(p.as_bytes(), &SaltString::encode_b64(&salt).unwrap()).unwrap().to_string()
}
fn password_ok(p: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| Argon2::default().verify_password(p.as_bytes(), &h).is_ok())
}
fn auth_file() -> PathBuf {
    std::env::var("PICAM_AUTH").map(PathBuf::from).unwrap_or_else(|_| data_dir().join("web/auth.json"))
}
pub fn set_login(user: &str) {
    let mut p = String::new();
    std::io::stdin().read_line(&mut p).unwrap();
    let p = p.trim_end_matches(['\r', '\n']);
    assert!(!user.is_empty() && p.chars().count() >= 8, "a user name and a password of at least 8 characters are needed");
    let a = Auth { user: user.into(), hash: hash_password(p), ..Default::default() };
    let _ = std::fs::create_dir_all(auth_file().parent().unwrap());
    write_with_backup(&auth_file(), &serde_json::to_vec(&a).unwrap()).unwrap();
    write_atomic(&backup_path(&auth_file()), &serde_json::to_vec(&a).unwrap()).unwrap();
    println!("login saved");
}
impl Web {
    fn save(&self, a: &Auth) -> std::io::Result<()> {
        write_with_backup(&auth_file(), &serde_json::to_vec(a).unwrap())
    }
    async fn ask(&self, path: PathBuf, q: Value) -> Result<Value, String> {
        let work = async {
            let mut s = UnixStream::connect(&path).await.map_err(|_| "The recorder is not running. It restarts by itself; try again in a moment.".to_string())?;
            s.write_all((q.to_string() + "\n").as_bytes()).await.map_err(|e| e.to_string())?;
            let mut line = String::new();
            BufReader::new(s).read_line(&mut line).await.map_err(|e| e.to_string())?;
            let mut v: Value = serde_json::from_str(&line).map_err(|_| "No answer from the recorder.".to_string())?;
            match v["error"].as_str() {
                Some(e) => Err(e.to_string()),
                None => Ok(v["ok"].take()),
            }
        };
        tokio::time::timeout(Duration::from_secs(10), work).await.unwrap_or_else(|_| Err("The recorder does not answer.".into()))
    }
    async fn recorder(&self, q: Value) -> Result<Value, String> {
        self.ask(self.run.join("recorder.sock"), q).await
    }
    async fn check<T: Send + 'static>(&self, f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
        let one = self.checking.clone().lock_owned().await;
        tokio::task::spawn_blocking(move || {
            let _one = one;
            f()
        })
        .await
        .ok()
    }
    fn signed_in(&self, h: &HeaderMap) -> bool {
        let now = unix_ms();
        let have = self.auth.lock().unwrap().tokens.clone();
        cookies(h).iter().map(|t| sha(t)).any(|t| have.iter().any(|x| x.id == t && now - x.used < KEEP_DAYS * DAY))
    }
    fn stamp(&self, h: &HeaderMap, now: i64) {
        let mine: Vec<String> = cookies(h).iter().map(|t| sha(t)).collect();
        let mut a = self.auth.lock().unwrap();
        let mut old: Vec<_> = a.tokens.iter_mut().filter(|t| mine.contains(&t.id) && (now - t.used).abs() > DAY).collect();
        if !old.is_empty() {
            old.iter_mut().for_each(|t| t.used = now);
            let _ = self.save(&a);
        }
    }
    fn renew(&self, h: &HeaderMap, secure: Secure) -> Option<String> {
        let now = unix_ms();
        let mut a = self.auth.lock().unwrap();
        for t in cookies(h) {
            let id = sha(&t);
            if let Some(x) = a.tokens.iter_mut().find(|x| x.id == id && (now - x.used).abs() > DAY) {
                x.used = now;
                let _ = self.save(&a);
                return Some(set_cookie(&t, secure, KEEP_DAYS));
            }
        }
        None
    }
}
fn cookies(h: &HeaderMap) -> Vec<String> {
    h.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).filter_map(|c| c.trim().strip_prefix("picams=").or(c.trim().strip_prefix("picam=")).map(String::from)).collect()
}
fn answer(r: Result<Value, String>) -> Response {
    match r {
        Ok(v) => Json(v).into_response(),
        Err(e) => fail(StatusCode::BAD_REQUEST, &e),
    }
}
#[derive(Deserialize)]
struct Login {
    user: String,
    password: String,
}
async fn login(State(w): App, Extension(secure): Extension<Secure>, Extension(Peer(who)): Extension<Peer>, Json(l): Json<Login>) -> Response {
    let asked = w.tries.lock().unwrap().ask(who, uptime());
    let n = match asked {
        Ok(n) => n,
        Err(wait) => return fail(StatusCode::TOO_MANY_REQUESTS, &format!("Too many wrong tries. Wait {wait} seconds.")),
    };
    let a = w.auth.lock().unwrap().clone();
    if a.hash.is_empty() {
        return fail(StatusCode::FORBIDDEN, "No login has been set up yet.");
    }
    let (u, p) = (l.user.trim().to_lowercase(), l.password);
    let good = w.check(move || password_ok(&p, &a.hash) && u == a.user.to_lowercase()).await.unwrap_or(false);
    if !good {
        if n <= 5 || n % 10 == 0 {
            let _ = w.recorder(json!({"cmd": "log", "kind": "login", "text": "Someone tried to log in with a wrong name or password."})).await;
        }
        return fail(StatusCode::UNAUTHORIZED, "Wrong name or password.");
    }
    w.tries.lock().unwrap().good(who);
    let token = random_hex(32);
    let saved = {
        let mut a = w.auth.lock().unwrap();
        let now = unix_ms();
        a.tokens.retain(|t| now - t.used < KEEP_DAYS * DAY);
        a.tokens.push(Token { id: sha(&token), used: now });
        let n = a.tokens.len().saturating_sub(5);
        a.tokens.drain(..n);
        w.save(&a)
    };
    if saved.is_err() {
        return fail(StatusCode::INTERNAL_SERVER_ERROR, "The login could not be saved.");
    }
    let _ = w.recorder(json!({"cmd": "log", "kind": "login", "text": "You logged in."})).await;
    ([(header::SET_COOKIE, set_cookie(&token, secure, KEEP_DAYS))], Json(json!({}))).into_response()
}
async fn logout(State(w): App, h: HeaderMap) -> Response {
    let gone: Vec<String> = cookies(&h).iter().map(|t| sha(t)).collect();
    {
        let mut a = w.auth.lock().unwrap();
        a.tokens.retain(|x| !gone.contains(&x.id));
        let _ = w.save(&a);
    }
    let clear = |s| (header::SET_COOKIE, set_cookie("", Secure(s), 0));
    (axum::response::AppendHeaders([clear(false), clear(true)]), Json(json!({}))).into_response()
}
#[derive(Deserialize)]
struct NewLogin {
    old: String,
    user: String,
    password: String,
}
async fn password(State(w): App, h: HeaderMap, Json(n): Json<NewLogin>) -> Response {
    if n.user.trim().is_empty() || n.password.chars().count() < 8 {
        return fail(StatusCode::BAD_REQUEST, "The password needs at least 8 characters.");
    }
    let hash = w.auth.lock().unwrap().hash.clone();
    let r = w.check(move || password_ok(&n.old, &hash).then(|| (n.user.trim().to_string(), hash_password(&n.password)))).await;
    let Some(Some((user, hash))) = r else { return fail(StatusCode::FORBIDDEN, "The current password is wrong.") };
    let saved = {
        let mut a = w.auth.lock().unwrap();
        let mine: Vec<String> = cookies(&h).iter().map(|t| sha(t)).collect();
        (a.user, a.hash) = (user, hash);
        a.tokens.retain(|t| mine.contains(&t.id));
        w.save(&a).and_then(|_| write_atomic(&backup_path(&auth_file()), &serde_json::to_vec(&*a).unwrap()))
    };
    if saved.is_err() {
        return fail(StatusCode::INTERNAL_SERVER_ERROR, "The new password could not be saved.");
    }
    let _ = w.recorder(json!({"cmd": "log", "kind": "login", "text": "The page password was changed. Other devices are logged out."})).await;
    Json(json!({})).into_response()
}
async fn cmd(State(w): App, Json(q): Json<Value>) -> Response {
    const OK: &[&str] = &[
        "status", "list", "sync", "history", "live", "events", "get_settings", "set_settings", "photo", "full_photo", "record", "arm", "test_mode", "restart_camera", "trash", "restore", "fav", "delete",
        "empty_trash", "fix_session",
    ];
    if !q["cmd"].as_str().is_some_and(|c| OK.contains(&c)) {
        return fail(StatusCode::BAD_REQUEST, "unknown command");
    }
    answer(w.recorder(q).await)
}
async fn time(State(w): App, h: HeaderMap, Json(q): Json<Value>) -> Response {
    let (ms, src) = (q["unix_ms"].clone(), q["source"].clone());
    let r = w.recorder(json!({"cmd": "set_time", "unix_ms": ms, "source": src})).await;
    if let (Ok(_), Some(new)) = (&r, ms.as_i64()) {
        w.stamp(&h, new.max(unix_ms()));
        let _ = w.ask(w.helper.clone(), json!({"cmd": "set_clock", "unix_ms": ms})).await;
        w.stamp(&h, unix_ms());
    }
    answer(r)
}
async fn system(State(w): App, Json(q): Json<Value>) -> Response {
    let c = match q["action"].as_str() {
        Some(a @ ("reboot" | "poweroff")) => {
            let text = if a == "reboot" { "The Pi was restarted from the page." } else { "The Pi was switched off from the page." };
            let _ = w.recorder(json!({"cmd": "log", "kind": "start", "text": text})).await;
            json!({"cmd": a})
        }
        _ => return fail(StatusCode::BAD_REQUEST, "unknown action"),
    };
    answer(w.ask(w.helper.clone(), c).await)
}
async fn secure(State(w): App, Extension(secure): Extension<Secure>, Json(q): Json<Value>) -> Response {
    if let Some(on) = q["only"].as_bool() {
        if on && !secure.0 {
            return fail(StatusCode::BAD_REQUEST, "Open the secure page first. That shows that it works on this phone.");
        }
        let mut a = w.auth.lock().unwrap();
        a.https_only = on;
        if w.save(&a).is_err() {
            return fail(StatusCode::INTERNAL_SERVER_ERROR, "This could not be saved.");
        }
    }
    Json(json!({"secure": secure.0, "only": w.auth.lock().unwrap().https_only, "ready": w.https.load(SeqCst), "address": crate::network::ADDRESS})).into_response()
}
async fn certificate() -> Response {
    match tokio::fs::read(crate::certs::tls_dir().join("ca.crt")).await {
        Ok(b) => ([(header::CONTENT_TYPE, "application/x-x509-ca-cert"), (header::CONTENT_DISPOSITION, "attachment; filename=\"picam.crt\"")], b).into_response(),
        Err(_) => fail(StatusCode::NOT_FOUND, "There is no certificate yet."),
    }
}
async fn stream(State(w): App, h: HeaderMap) -> Response {
    let (mut tx, rx) = tokio::io::duplex(8192);
    tokio::spawn(tokio::time::timeout(Duration::from_secs(120), async move {
        let _ = tx.write_all(b"retry: 300\n\n").await;
        loop {
            let mut why = "The recorder is not running. It restarts by itself.";
            if let Ok(mut s) = UnixStream::connect(w.run.join("recorder.sock")).await {
                if s.write_all(b"{\"cmd\":\"watch\"}\n").await.is_ok() {
                    let mut lines = BufReader::new(s).lines();
                    let mut told = false;
                    loop {
                        let l = match tokio::time::timeout(Duration::from_secs(12), lines.next_line()).await {
                            Ok(Ok(Some(l))) => l,
                            Ok(Ok(None)) if !told => {
                                why = "Too many pages are open at the same time. Close one of them.";
                                break;
                            }
                            _ => break,
                        };
                        told = true;
                        if !w.signed_in(&h) {
                            let _ = tx.write_all(b"event: out\ndata: 1\n\n").await;
                            return;
                        }
                        if tx.write_all(format!("data: {l}\n\n").as_bytes()).await.is_err() {
                            return;
                        }
                    }
                }
            }
            if tx.write_all(format!("event: down\ndata: {why}\n\n").as_bytes()).await.is_err() {
                return;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }));
    ([(header::CONTENT_TYPE, "text/event-stream"), (header::CACHE_CONTROL, "no-store")], Body::from_stream(tokio_util::io::ReaderStream::new(rx))).into_response()
}
async fn network(State(w): App, Json(mut q): Json<Value>) -> Response {
    if !q.is_object() {
        return fail(StatusCode::BAD_REQUEST, "unknown action");
    }
    q["cmd"] = json!("network");
    answer(w.ask(w.helper.clone(), q).await)
}

async fn send_file(path: PathBuf, kind: &'static str, h: &HeaderMap, cache: &'static str, saving: Option<&Arc<AtomicUsize>>) -> Response {
    let Ok(mut f) = tokio::fs::File::open(&path).await else { return fail(StatusCode::NOT_FOUND, "not found") };
    let Ok(len) = f.metadata().await.map(|m| m.len()) else { return fail(StatusCode::NOT_FOUND, "not found") };
    let mut out = HeaderMap::new();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    out.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let asked = h.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("bytes=")).filter(|v| !v.contains(','));
    let (mut a, mut b, mut code) = (0, len.saturating_sub(1), StatusCode::OK);
    if let Some((x, y)) = asked.and_then(|v| v.split_once('-')) {
        let r = match (x.parse::<u64>(), y.parse::<u64>()) {
            (Ok(x), Ok(y)) => Some((x, y.min(len.saturating_sub(1)))),
            (Ok(x), Err(_)) if y.is_empty() => Some((x, len.saturating_sub(1))),
            (Err(_), Ok(n)) if x.is_empty() => Some((len.saturating_sub(n), len.saturating_sub(1))),
            _ => None,
        };
        if let Some((x, y)) = r {
            if x > y || x >= len {
                return (StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{len}"))]).into_response();
            }
            (a, b, code) = (x, y, StatusCode::PARTIAL_CONTENT);
            out.insert(header::CONTENT_RANGE, format!("bytes {a}-{b}/{len}").parse().unwrap());
        }
    }
    let n = if len == 0 { 0 } else { b - a + 1 };
    out.insert(header::CONTENT_LENGTH, n.into());
    if a > 0 && f.seek(std::io::SeekFrom::Start(a)).await.is_err() {
        return fail(StatusCode::INTERNAL_SERVER_ERROR, "read error");
    }
    let f = f.take(n);
    let body = match saving {
        Some(c) => Body::from_stream(tokio_util::io::ReaderStream::with_capacity(Counted::new(f, c), 64 << 10)),
        None => Body::from_stream(tokio_util::io::ReaderStream::with_capacity(f, 64 << 10)),
    };
    (code, out, body).into_response()
}
fn safe_name(n: &str) -> String {
    n.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).take(60).collect()
}
#[derive(Deserialize)]
struct ZipAsk {
    name: String,
    files: Vec<ZipFile>,
}
#[derive(Deserialize)]
struct ZipFile {
    id: String,
    name: String,
    stamp: u32,
}
async fn zip_ask(State(w): App, Json(q): Json<ZipAsk>) -> Response {
    let (mut files, mut used) = (vec![], HashSet::new());
    for f in q.files.iter().take(5000) {
        if !valid_id(&f.id) {
            return fail(StatusCode::BAD_REQUEST, "not a recording");
        }
        let ext = if f.id.ends_with('p') { "jpg" } else { "mp4" };
        let path = w.dir.join("media").join(format!("{}.{ext}", f.id));
        let Ok(m) = tokio::fs::metadata(&path).await else {
            return fail(StatusCode::BAD_REQUEST, "One of these recordings is gone. Choose again.");
        };
        let mut name = safe_name(&f.name);
        if name.is_empty() || !used.insert(name.clone()) {
            name = format!("{}.{ext}", f.id);
        }
        files.push(crate::zip::Entry { name, stamp: f.stamp, path, size: m.len() });
    }
    if files.is_empty() || q.files.len() > files.len() || crate::zip::total(&files) > crate::zip::MOST {
        return fail(StatusCode::BAD_REQUEST, "Too much for one download. 4 GB is the most.");
    }
    let id = random_hex(16);
    let mut z = w.zips.lock().unwrap();
    z.push_back(Zip { id: id.clone(), name: safe_name(&q.name), files: Arc::new(files) });
    while z.len() > 4 {
        z.pop_front();
    }
    Json(json!({"id": id})).into_response()
}
async fn zip_get(State(w): App, UrlPath(id): UrlPath<String>) -> Response {
    let Some((name, files)) = w.zips.lock().unwrap().iter().find(|z| z.id == id).map(|z| (z.name.clone(), z.files.clone())) else {
        return fail(StatusCode::NOT_FOUND, "not found");
    };
    let size = crate::zip::total(&files);
    let (mut tx, rx) = tokio::io::duplex(256 << 10);
    let web = w.clone();
    tokio::spawn(async move {
        let done = AtomicUsize::new(0);
        let keep = async {
            loop {
                let ids: Vec<_> = files[done.load(SeqCst).min(files.len())..].iter().filter_map(|e| e.path.file_stem()?.to_str()).collect();
                let _ = web.recorder(json!({"cmd": "saving", "ids": ids})).await;
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        };
        tokio::select! {
            r = crate::zip::write(&mut tx, &files, &done) => if let Err(e) = r { eprintln!("zip: {e}") },
            _ = keep => {}
        }
    });
    let head = [
        (header::CONTENT_TYPE, "application/zip".to_string()),
        (header::CONTENT_LENGTH, size.to_string()),
        (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\"")),
        (header::CACHE_CONTROL, "no-store".to_string()),
    ];
    (head, Body::from_stream(tokio_util::io::ReaderStream::with_capacity(Counted::new(rx, &w.saving), 64 << 10))).into_response()
}
async fn saving(State(w): App) -> Response {
    Json(json!({"n": w.saving.load(SeqCst)})).into_response()
}
async fn media(State(w): App, UrlPath(name): UrlPath<String>, Query(q): Query<HashMap<String, String>>, h: HeaderMap) -> Response {
    let (id, ext) = name.split_once('.').unwrap_or((&name, ""));
    let kind = match ext {
        "mp4" => "video/mp4",
        "jpg" => "image/jpeg",
        _ => return fail(StatusCode::NOT_FOUND, "not found"),
    };
    if !valid_id(id) {
        return fail(StatusCode::NOT_FOUND, "not found");
    }
    let mut r = send_file(w.dir.join("media").join(&name), kind, &h, "private, max-age=86400", q.get("save").map(|_| &w.saving)).await;
    if let Some(n) = q.get("save") {
        if let Ok(v) = format!("attachment; filename=\"{}\"", safe_name(n)).parse() {
            r.headers_mut().insert(header::CONTENT_DISPOSITION, v);
        }
    }
    r
}
async fn file_facts(State(w): App, UrlPath(id): UrlPath<String>) -> Response {
    if !valid_id(&id) || !id.ends_with('v') {
        return fail(StatusCode::NOT_FOUND, "not found");
    }
    let file = w.dir.join("media").join(format!("{id}.mp4"));
    match tokio::task::spawn_blocking(move || crate::mp4::about(&file)).await {
        Ok(Some((profile, level, pictures))) => {
            let profile = match profile {
                66 => "Baseline",
                77 => "Main",
                100 => "High",
                _ => "",
            };
            Json(json!({"coding": "H.264", "profile": profile, "level": level as f64 / 10.0, "pictures": pictures})).into_response()
        }
        _ => fail(StatusCode::NOT_FOUND, "not found"),
    }
}
async fn thumb(State(w): App, UrlPath(name): UrlPath<String>, h: HeaderMap) -> Response {
    match name.strip_suffix(".jpg") {
        Some(id) if valid_id(id) => send_file(w.dir.join("thumbs").join(&name), "image/jpeg", &h, "private, max-age=31536000, immutable", None).await,
        _ => fail(StatusCode::NOT_FOUND, "not found"),
    }
}
async fn live(State(w): App, UrlPath((gen, name)): UrlPath<(u32, String)>, h: HeaderMap) -> Response {
    let kind = match name.split_once('.') {
        Some(("live", "m3u8")) => "application/vnd.apple.mpegurl",
        Some(("init", "mp4")) => "video/mp4",
        Some((n, "m4s")) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => "video/iso.segment",
        _ => return fail(StatusCode::NOT_FOUND, "not found"),
    };
    if name == "live.m3u8" {
        let ask = {
            let mut l = w.live_asked.lock().unwrap();
            let ask = uptime() - *l > 3.0;
            if ask {
                *l = uptime();
            }
            ask
        };
        if ask {
            let _ = w.recorder(json!({"cmd": "live"})).await;
        }
    }
    send_file(w.run.join("live").join(gen.to_string()).join(name), kind, &h, "no-store", None).await
}

macro_rules! parts {
    ($kind:expr, $($name:expr),+) => {
        get(|| async {
            let dev = std::env::var("PICAM_UI").ok().and_then(|d| [$($name),+].iter().map(|n| std::fs::read_to_string(std::path::Path::new(&d).join(n)).ok()).collect::<Option<Vec<_>>>());
            let text = dev.map_or_else(|| concat!($(include_str!(concat!("../ui/", $name)), "\n"),+).to_string(), |v| v.join("\n"));
            ([(header::CONTENT_TYPE, $kind), (header::CACHE_CONTROL, "no-cache")], text)
        })
    };
}
macro_rules! page {
    ($file:literal, $kind:literal) => {
        get(|| async { ([(header::CONTENT_TYPE, $kind), (header::CACHE_CONTROL, "no-cache")], &include_bytes!(concat!("../ui/", $file))[..]) })
    };
}
async fn guard(State(w): App, Extension(secure): Extension<Secure>, r: Request, next: Next) -> Response {
    let p = r.uri().path();
    let own = r.headers().get(header::HOST).is_some_and(|h| h.as_bytes() == crate::network::ADDRESS.as_bytes());
    if own && !secure.0 && p != "/picam.crt" && w.https.load(SeqCst) && w.auth.lock().unwrap().https_only {
        let to = format!("https://{}{}", crate::network::ADDRESS, r.uri().path_and_query().map_or("/", |x| x.as_str()));
        return (StatusCode::TEMPORARY_REDIRECT, [(header::LOCATION, to)]).into_response();
    }
    let inside = ["/api/", "/media/", "/thumb/", "/live/"].iter().any(|x| p.starts_with(x));
    if inside && p != "/api/login" && !w.signed_in(r.headers()) {
        return fail(StatusCode::UNAUTHORIZED, "Please log in.");
    }
    if r.method() != Method::GET && r.headers().get("x-picam").is_none() {
        return fail(StatusCode::FORBIDDEN, "not allowed");
    }
    let login = p == "/api/login";
    let fresh = if inside && p != "/api/login" && p != "/api/logout" { w.renew(r.headers(), secure) } else { None };
    let r = if r.method() == Method::GET {
        r
    } else {
        let (head, body) = r.into_parts();
        match tokio::time::timeout(BODY, axum::body::to_bytes(body, if login { 4 << 10 } else { 1 << 20 })).await {
            Ok(Ok(b)) => Request::from_parts(head, Body::from(b)),
            Ok(Err(_)) => return fail(StatusCode::PAYLOAD_TOO_LARGE, "too much"),
            Err(_) => return fail(StatusCode::REQUEST_TIMEOUT, "too slow"),
        }
    };
    let mut out = next.run(r).await;
    let h = out.headers_mut();
    if let Some(v) = fresh.and_then(|c| c.parse().ok()) {
        h.append(header::SET_COOKIE, v);
    }
    for (k, v) in [
        ("content-security-policy", "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("x-frame-options", "DENY"),
    ] {
        h.insert(k, HeaderValue::from_static(v));
    }
    out
}
async fn talk(io: impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin, app: Router, who: IpAddr, secure: bool) {
    let app = TowerToHyperService::new(app);
    let each = hyper::service::service_fn(move |mut r: hyper::Request<hyper::body::Incoming>| {
        r.extensions_mut().insert(Peer(who));
        r.extensions_mut().insert(Secure(secure));
        hyper::service::Service::call(&app, r)
    });
    let _ = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(IDLE).serve_connection(TokioIo::new(io), each).await;
}
async fn serve(l: TcpListener, tls: Option<tokio_rustls::TlsAcceptor>, app: Router) {
    let alive = socket2::TcpKeepalive::new().with_time(Duration::from_secs(60)).with_interval(Duration::from_secs(10));
    loop {
        let Ok((s, from)) = l.accept().await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let _ = socket2::SockRef::from(&s).set_tcp_keepalive(&alive);
        let (tls, app) = (tls.clone(), app.clone());
        tokio::spawn(async move {
            match tls {
                None => talk(s, app, from.ip(), false).await,
                Some(tls) => {
                    if let Ok(Ok(s)) = tokio::time::timeout(Duration::from_secs(8), tls.accept(s)).await {
                        talk(s, app, from.ip(), true).await;
                    }
                }
            }
        });
    }
}
async fn open_https() -> Result<(TcpListener, tokio_rustls::TlsAcceptor), Box<dyn std::error::Error>> {
    let config = crate::certs::config()?;
    let l = TcpListener::bind(std::env::var("PICAM_LISTEN_TLS").unwrap_or_else(|_| "0.0.0.0:443".into())).await?;
    Ok((l, Arc::new(config).into()))
}
#[tokio::main(worker_threads = 2)]
pub async fn main() {
    let w = Arc::new(Web {
        dir: data_dir(),
        run: run_dir(),
        helper: std::env::var("PICAM_HELPER").unwrap_or_else(|_| "/run/picam-helper/helper.sock".into()).into(),
        auth: Mutex::new(read_json(&auth_file()).unwrap_or_default()),
        tries: Mutex::default(),
        checking: Arc::default(),
        https: AtomicBool::new(false),
        live_asked: Mutex::new(0.0),
        zips: Mutex::default(),
        saving: Arc::default(),
    });
    let app = Router::new()
        .route("/", page!("index.html", "text/html; charset=utf-8"))
        .route("/app.js", parts!("text/javascript; charset=utf-8", "core.js", "live.js", "library.js", "monitor.js", "settings.js", "start.js"))
        .route("/app.css", parts!("text/css; charset=utf-8", "core.css", "live.css", "library.css", "monitor.css", "settings.css"))
        .route("/tokens.css", page!("tokens.css", "text/css; charset=utf-8"))
        .route("/base.css", page!("base.css", "text/css; charset=utf-8"))
        .route("/fonts/text.woff2", page!("fonts/text.woff2", "font/woff2"))
        .route("/fonts/mono.woff2", page!("fonts/mono.woff2", "font/woff2"))
        .route("/icon.png", page!("icon.png", "image/png"))
        .route("/manifest.json", page!("manifest.json", "application/manifest+json"))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/password", post(password))
        .route("/api/cmd", post(cmd))
        .route("/api/time", post(time))
        .route("/api/system", post(system))
        .route("/api/network", post(network))
        .route("/api/secure", post(secure))
        .route("/api/stream", get(stream))
        .route("/api/zip", post(zip_ask))
        .route("/api/zip/{id}", get(zip_get))
        .route("/api/saving", post(saving))
        .route("/picam.crt", get(certificate))
        .route("/media/{name}", get(media))
        .route("/api/file/{id}", get(file_facts))
        .route("/thumb/{name}", get(thumb))
        .route("/live/{gen}/{name}", get(live))
        .layer(middleware::from_fn_with_state(w.clone(), guard))
        .with_state(w.clone());
    match open_https().await {
        Ok((l, tls)) => {
            w.https.store(true, SeqCst);
            tokio::spawn(serve(l, Some(tls), app.clone()));
        }
        Err(e) => eprintln!("no https: {e}"),
    }
    let addr = std::env::var("PICAM_LISTEN").unwrap_or_else(|_| "0.0.0.0:80".into());
    let l = TcpListener::bind(&addr).await.expect("cannot open the web port");
    notify("READY=1");
    serve(l, None, app).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guessing_stays_slow_and_locks_out_only_the_guesser() {
        let ip = |n: u32| IpAddr::from((0x0a2a_0000 + n).to_be_bytes());
        let day = |guessers: u32| {
            let (mut t, mut tried) = (Tries::default(), 0);
            for s in (0..86_400).step_by(5) {
                tried += (0..guessers).filter(|g| t.ask(ip(*g), 100.0 + s as f64).is_ok()).count();
            }
            assert!(t.by.len() <= Tries::PLACES);
            tried
        };
        assert!(day(1) < 300);
        assert!(day(300) < 9000);
        let mut t = Tries::default();
        assert_eq!((0..9).filter(|_| t.ask(ip(1), 50.0).is_ok()).count(), 5);
        assert_eq!(t.ask(ip(1), 50.0), Err(5.0));
        assert_eq!(t.ask(ip(2), 50.0), Ok(1));
        t.good(ip(2));
        assert_eq!(t.ask(ip(2), 50.0), Ok(1));
    }
}
