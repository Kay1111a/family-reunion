use include_dir::{include_dir, Dir};
use kinfolk_core::{command, db::Sqlite};
use serde_json::{json, Value};
use std::{io::Read, path::Path, thread};
use tiny_http::{Header, Method, Request, Response, Server};

static ASSETS: Dir<'static> = include_dir!("$OUT_DIR/web");
const MAX_BODY: u64 = 256 * 1024 * 1024;

pub struct Endpoint {
    pub origin: String,
    pub key: String,
}

fn answer(req: Request, status: u16, content_type: &str, bytes: Vec<u8>) {
    let mut response = Response::from_data(bytes).with_status_code(status);
    response.add_header(Header::from_bytes("Content-Type", content_type).unwrap());
    response.add_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
    response.add_header(Header::from_bytes("X-Content-Type-Options", "nosniff").unwrap());
    let _ = req.respond(response);
}
fn value(req: &Request, field: &str) -> String {
    req.headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(field))
        .map(|h| h.value.as_str().to_owned())
        .unwrap_or_default()
}
fn content_type(file: &str) -> &'static str {
    match file.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "css" => "text/css",
        "woff2" => "font/woff2",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "wasm" => "application/wasm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
pub fn start(database_path: &Path) -> Result<Endpoint, String> {
    let db = Sqlite::open(database_path)?;
    command(&db, "initialize", &json!({"manual_family_groups":true}))?;
    let server = Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
    let addr = server
        .server_addr()
        .to_ip()
        .ok_or("A local network address is required.")?
        .to_string();
    let origin = format!("http://{addr}");
    let mut random = [0u8; 24];
    getrandom::getrandom(&mut random).map_err(|e| e.to_string())?;
    let key: String = random.iter().map(|n| format!("{n:02x}")).collect();
    let secret = key.clone();
    let expected_origin = origin.clone();
    thread::spawn(move || {
        for mut req in server.incoming_requests() {
            if value(&req, "Host") != addr {
                answer(req, 403, "text/plain", b"Local archive only".to_vec());
                continue;
            }
            let file = req
                .url()
                .split('?')
                .next()
                .unwrap_or("/")
                .trim_start_matches('/')
                .to_owned();
            if file == "api" {
                if req.method() != &Method::Post
                    || value(&req, "Origin") != expected_origin
                    || value(&req, "X-Kinfolk-Key") != secret
                {
                    answer(
                        req,
                        403,
                        "application/json",
                        br#"{"error":"This archive belongs to its desktop window."}"#.to_vec(),
                    );
                    continue;
                }
                let mut body = Vec::new();
                if req
                    .as_reader()
                    .take(MAX_BODY + 1)
                    .read_to_end(&mut body)
                    .is_err()
                    || body.len() as u64 > MAX_BODY
                {
                    answer(
                        req,
                        413,
                        "application/json",
                        br#"{"error":"This import exceeds the desktop request limit."}"#.to_vec(),
                    );
                    continue;
                }
                let result = serde_json::from_slice::<Value>(&body)
                    .map_err(|e| e.to_string())
                    .and_then(|v| {
                        let cmd = v["cmd"].as_str().unwrap_or_default();
                        let mut data = command(&db, cmd, &v["payload"])?;
                        if cmd == "archive" {
                            data["version"] = env!("CARGO_PKG_VERSION").into();
                        }
                        Ok(data)
                    });
                let (code, result) = match result {
                    Ok(v) => (200, json!({"value":v})),
                    Err(e) => (400, json!({"error":e})),
                };
                answer(
                    req,
                    code,
                    "application/json",
                    result.to_string().into_bytes(),
                );
            } else if req.method() == &Method::Get || req.method() == &Method::Head {
                let file = if file.is_empty() { "index.html" } else { &file };
                if let Some(found) = ASSETS.get_file(file) {
                    answer(req, 200, content_type(file), found.contents().to_vec());
                } else {
                    answer(req, 404, "text/plain", b"File not found".to_vec());
                }
            } else {
                answer(req, 405, "text/plain", vec![]);
            }
        }
    });
    Ok(Endpoint { origin, key })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpStream,
        time::{SystemTime, UNIX_EPOCH},
    };
    fn request(endpoint: &Endpoint, method: &str, path: &str, key: &str, body: &str) -> String {
        let host = endpoint.origin.strip_prefix("http://").unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        write!(s,"{method} {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: {}\r\nX-Kinfolk-Key: {key}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",endpoint.origin,body.len()).unwrap();
        let mut bytes = Vec::new();
        s.read_to_end(&mut bytes).unwrap();
        String::from_utf8_lossy(&bytes).into_owned()
    }
    #[test]
    fn native_http_and_sqlite_survive_reopen() {
        let folder = std::env::temp_dir().join(format!(
            "kinfolk-check-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&folder).unwrap();
        let file = folder.join("archive.sqlite3");
        let endpoint = start(&file).unwrap();
        let index = request(&endpoint, "GET", "/", "", "");
        assert!(index.contains("id=\"folder-page\""));
        assert!(index.contains("href=\"desktop.css\""));
        assert!(index.contains("src=\"desktop-shell.js\""));
        assert!(request(&endpoint, "GET", "/desktop.css", "", "").contains("text/css"));
        assert!(request(
            &endpoint,
            "POST",
            "/api",
            "incorrect",
            r#"{"cmd":"archive","payload":{}}"#
        )
        .starts_with("HTTP/1.1 403"));
        let result = request(
            &endpoint,
            "POST",
            "/api",
            &endpoint.key,
            r#"{"cmd":"create_family","payload":{"name":"Desktop test"}}"#,
        );
        assert!(result.contains("Desktop test"));
        let api = |body| request(&endpoint, "POST", "/api", &endpoint.key, body);
        assert!(api(r#"{"cmd":"archive","payload":{}}"#).contains(env!("CARGO_PKG_VERSION")));
        assert!(api(r#"{"cmd":"save_person","payload":{"id":"native-guest","given":"Guest","surname":"North","gender":"other"}}"#).contains("native-guest"));
        assert!(api(r#"{"cmd":"update_person","payload":{"id":"native-guest","given":"Edited","surname":"North","gender":"other"}}"#).contains("native-guest"));
        assert!(api(r#"{"cmd":"get_person","payload":{"id":"native-guest"}}"#).contains("Edited"));
        assert!(
            api(r#"{"cmd":"delete_person","payload":{"id":"native-guest"}}"#)
                .contains(r#"{"value":null}"#)
        );
        let next = start(&file).unwrap();
        assert!(request(
            &next,
            "POST",
            "/api",
            &next.key,
            r#"{"cmd":"get_person","payload":{"id":"native-guest"}}"#
        )
        .contains("Record could not be found"));
        assert!(request(
            &next,
            "POST",
            "/api",
            &next.key,
            r#"{"cmd":"list_families","payload":{}}"#
        )
        .contains("Desktop test"));
        // On Unix a database may be unlinked while the brief test server still owns it.
        #[cfg(unix)]
        std::fs::remove_dir_all(folder).unwrap();
    }
}
