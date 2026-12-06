use laravel::config::Section;
use serde::Serialize;
use std::net::Ipv6Addr;

#[derive(Clone, Section)]
pub struct BrowserRealtime {
    #[env("BROWSER_REVERB_APP_KEY")]
    key: Option<String>,
    #[env("BROWSER_REVERB_HOST")]
    host: Option<String>,
    #[env("BROWSER_REVERB_PORT")]
    port: Option<u16>,
    #[env("BROWSER_REVERB_SCHEME")]
    scheme: Option<String>,
}

#[derive(Serialize)]
pub struct Endpoint {
    key: String,
    host: String,
    port: u16,
    scheme: &'static str,
}

impl Endpoint {
    fn websocket_origin(&self) -> String {
        let scheme = if self.scheme == "https" { "wss" } else { "ws" };
        format!("{scheme}://{}:{}", self.host, self.port)
    }
}

impl BrowserRealtime {
    pub fn endpoint(&self, allow_insecure: bool) -> Option<Endpoint> {
        let key = self.key.as_deref().filter(|key| {
            !key.is_empty()
                && key.len() <= 128
                && key
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        })?;
        let host = self.host.as_deref()?;
        let port = self.port.filter(|port| *port != 0)?;
        let scheme = match self.scheme.as_deref()? {
            "http" if allow_insecure => "http",
            "https" => "https",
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

        Some(Endpoint {
            key: key.to_owned(),
            host,
            port,
            scheme,
        })
    }

    pub fn websocket_origin(&self, allow_insecure: bool) -> Option<String> {
        self.endpoint(allow_insecure)
            .map(|endpoint| endpoint.websocket_origin())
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
            ("192.168.1.20", "https", 8443, Some("wss://192.168.1.20:8443")),
            ("playroom.local", "https", 443, Some("wss://playroom.local:443")),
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
                key: Some("public-key".into()),
                host: Some(host.into()),
                port: Some(port),
                scheme: Some(scheme.into()),
            };
            assert_eq!(config.websocket_origin(true).as_deref(), expected);
            let secure = expected.filter(|origin| origin.starts_with("wss://"));
            assert_eq!(config.websocket_origin(false).as_deref(), secure);
            let endpoint = config.endpoint(true);
            assert_eq!(endpoint.is_some(), expected.is_some());
            if let Some(endpoint) = endpoint {
                let value = serde_json::to_value(endpoint).unwrap();
                assert_eq!(value["key"], "public-key");
                assert_eq!(value["scheme"], scheme);
                assert_eq!(value["port"], port);
                assert_eq!(value.as_object().unwrap().len(), 4);
            }
        }
    }

    #[test]
    fn missing_or_invalid_public_key_disables_endpoint_and_csp_source() {
        for key in [None, Some(""), Some("bad key"), Some("bad/key")] {
            let config = BrowserRealtime {
                key: key.map(str::to_owned),
                host: Some("games.example".into()),
                port: Some(443),
                scheme: Some("https".into()),
            };
            assert!(config.endpoint(false).is_none());
            assert!(config.websocket_origin(false).is_none());
        }
    }
}
