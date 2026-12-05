use laravel::config::Section;
use std::net::Ipv6Addr;

#[derive(Clone, Section)]
pub struct BrowserRealtime {
    #[env("VITE_REVERB_HOST")]
    host: Option<String>,
    #[env("VITE_REVERB_PORT")]
    port: Option<u16>,
    #[env("VITE_REVERB_SCHEME")]
    scheme: Option<String>,
}

impl BrowserRealtime {
    pub fn websocket_origin(&self, allow_insecure: bool) -> Option<String> {
        let host = self.host.as_deref()?;
        let port = self.port.filter(|port| *port != 0)?;
        let scheme = match self.scheme.as_deref()? {
            "http" if allow_insecure => "ws",
            "https" => "wss",
            _ => return None,
        };
        let address = host
            .strip_prefix('[')
            .and_then(|host| host.strip_suffix(']'))
            .unwrap_or(host);
        let host = if let Ok(ip) = address.parse::<Ipv6Addr>() {
            format!("[{ip}]")
        } else if !host.is_empty()
            && host
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        {
            host.to_owned()
        } else {
            return None;
        };

        Some(format!("{scheme}://{host}:{port}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_reverb_origin_accepts_only_single_websocket_sources() {
        for (host, scheme, port, expected) in [
            ("games.example", "https", 443, Some("wss://games.example:443")),
            ("127.0.0.1", "http", 8080, Some("ws://127.0.0.1:8080")),
            ("[::1]", "http", 8080, Some("ws://[::1]:8080")),
            ("::1", "http", 8080, Some("ws://[::1]:8080")),
            ("evil.test; script-src *", "https", 443, None),
            ("evil.test/path", "https", 443, None),
            ("*.example", "https", 443, None),
            ("user@evil.test", "https", 443, None),
            ("games.example", "file", 443, None),
            ("games.example", "https", 0, None),
        ] {
            let config = BrowserRealtime {
                host: Some(host.into()),
                port: Some(port),
                scheme: Some(scheme.into()),
            };
            assert_eq!(config.websocket_origin(true).as_deref(), expected);
            let secure = expected.filter(|origin| origin.starts_with("wss://"));
            assert_eq!(config.websocket_origin(false).as_deref(), secure);
        }
    }
}
