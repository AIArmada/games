use laravel::http::{Next, middleware};
use laravel::prelude::*;
use std::net::Ipv6Addr;

use crate::config::browser::BrowserRealtime;

fn gameplay_socket_origin(origin: &str, allow_insecure: bool) -> Option<String> {
    let (scheme, authority) = origin.split_once("://")?;
    let (scheme, default_port) = match scheme {
        "https" => ("wss", 443),
        "http" if allow_insecure => ("ws", 80),
        _ => return None,
    };
    let (host, port) = if let Some(address) = authority.strip_prefix('[') {
        let (address, suffix) = address.split_once(']')?;
        let ip: Ipv6Addr = address.parse().ok()?;
        let port = if suffix.is_empty() {
            default_port
        } else {
            suffix.strip_prefix(':')?.parse::<u16>().ok()?
        };
        (format!("[{ip}]"), port)
    } else {
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => (host, port.parse::<u16>().ok()?),
            None => (authority, default_port),
        };
        if host.is_empty()
            || !host
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        {
            return None;
        }
        (host.to_ascii_lowercase(), port)
    };
    (port != 0).then(|| format!("{scheme}://{host}:{port}"))
}

#[middleware]
pub async fn secure_browser(request: Request, next: Next) -> Response {
    let config = laravel::config();
    let development_assets = config.app.env.is_local() && config.app.public_path("hot").is_file();
    let allow_insecure = matches!(config.app.env.as_str(), "local" | "testing");
    let gameplay_origin = gameplay_socket_origin(&request.origin(), allow_insecure);
    let mut response = next
        .run(request)
        .await
        .with_header("cache-control", "private, no-store")
        .with_header("referrer-policy", "no-referrer")
        .with_header("x-frame-options", "DENY");
    if !development_assets {
        let mut connections = "'self'".to_owned();
        if let Some(origin) = &gameplay_origin {
            connections.push(' ');
            connections.push_str(origin);
        }
        if let Some(origin) = config.section::<BrowserRealtime>().websocket_origin(allow_insecure)
            && gameplay_origin.as_ref() != Some(&origin)
        {
            connections.push(' ');
            connections.push_str(&origin);
        }
        let policy = format!(
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src {connections}; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'"
        );
        response = response.with_header("content-security-policy", policy);
    }

    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gameplay_socket_source_is_exact_and_secure_outside_local_testing() {
        for (origin, expected) in [
            ("https://games.example", Some("wss://games.example:443")),
            ("https://games.example:8443", Some("wss://games.example:8443")),
            ("http://127.0.0.1:8000", Some("ws://127.0.0.1:8000")),
            ("http://[::1]", Some("ws://[::1]:80")),
            ("https://games.example:0", None),
            ("https://games.example:65536", None),
            ("https://games.example/path", None),
            ("https://games.example; connect-src *", None),
            ("https://*.example", None),
            ("https://user@games.example", None),
            ("https://[::1]garbage", None),
        ] {
            assert_eq!(gameplay_socket_origin(origin, true).as_deref(), expected);
            assert_eq!(
                gameplay_socket_origin(origin, false).as_deref(),
                expected.filter(|source| source.starts_with("wss://"))
            );
        }
    }
}
