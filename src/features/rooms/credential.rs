use laravel::cookie::{Cookie, SameSite};
use laravel::prelude::*;

use super::{
    now_ms,
    state::{Role, Room},
    storage,
};
use std::collections::BTreeSet;

const HEADER: &str = "x-party-admission";
const MAX_ACTIVE: usize = 8;
const MAX_PRESENTED: usize = 32;

pub struct Credential {
    channel: String,
    token: String,
}

impl Credential {
    pub fn from_request(request: &Request) -> Option<Self> {
        let headers = request.headers().get_all(HEADER);
        let mut values = headers.iter();
        let channel = values.next()?.to_str().ok()?;
        if values.next().is_some() || !valid_channel(channel) {
            return None;
        }

        Self::from_channel(request, channel)
    }

    /// Select the exact admission cookie named by a public admission channel. WebSocket upgrades
    /// cannot set `X-Party-Admission`, so the handshake supplies the channel as its validated
    /// subprotocol while the secret stays in the HttpOnly cookie.
    pub fn from_channel(request: &Request, channel: &str) -> Option<Self> {
        if !valid_channel(channel) {
            return None;
        }
        let name = cookie_name(channel, request.is_secure());
        let mut found = false;
        for header in request.headers().get_all("cookie").iter() {
            for pair in header.to_str().ok()?.split(';') {
                if let Some((candidate, _)) = pair.trim().split_once('=')
                    && candidate == name
                {
                    if found {
                        return None;
                    }
                    found = true;
                }
            }
        }
        if !found {
            return None;
        }

        let token = request.cookie(&name)?;
        Some(Self {
            channel: channel.to_owned(),
            token,
        })
    }

    /// Build a credential for tests from a known channel and token.
    #[cfg(test)]
    pub(super) fn for_test(channel: String, token: String) -> Self {
        Self { channel, token }
    }

    pub fn role(&self, room: &Room, now: i64) -> Option<Role> {
        room.role(&self.token, now)
            .filter(|role| room.channel(*role) == self.channel)
    }

    pub fn removal(&self, secure: bool) -> Cookie {
        cookie(&self.channel, "", secure)
    }
}

pub struct Budget {
    stale: Vec<String>,
    active: usize,
    secure: bool,
}

impl Budget {
    pub async fn inspect(request: &Request) -> laravel::Result<Self> {
        let secure = request.is_secure();
        let mut channels = BTreeSet::new();
        for header in request.headers().get_all("cookie").iter() {
            let header = header.to_str().map_err(|_| laravel::abort(400))?;
            for pair in header.split(';') {
                let Some((name, _)) = pair.trim().split_once('=') else {
                    continue;
                };
                let Some(channel) = name.strip_prefix(prefix(secure)) else {
                    continue;
                };
                if !valid_channel(channel) {
                    continue;
                }
                if !channels.insert(channel.to_owned()) {
                    return Err(laravel::abort(400));
                }
                if channels.len() > MAX_PRESENTED {
                    return Err(laravel::abort(431));
                }
            }
        }

        let mut budget = Self {
            stale: Vec::new(),
            active: 0,
            secure,
        };
        for channel in channels {
            let credential = request.cookie(&cookie_name(&channel, secure)).map(|token| Credential {
                channel: channel.clone(),
                token,
            });
            let code = &channel[6..10];
            let live = if let Some(credential) = credential {
                storage::read(&storage::key(code)?)
                    .await?
                    .is_some_and(|room| credential.role(&room, now_ms()).is_some())
            } else {
                false
            };
            if live {
                budget.active += 1;
            } else {
                budget.stale.push(channel);
            }
        }
        Ok(budget)
    }

    pub fn full(&self) -> bool {
        self.active >= MAX_ACTIVE
    }

    pub fn clean(self, response: Response) -> Response {
        self.stale.into_iter().fold(response, |response, channel| {
            response.without_cookie(cookie(&channel, "", self.secure))
        })
    }
}

pub fn cookie(channel: &str, token: &str, secure: bool) -> Cookie {
    Cookie::new(cookie_name(channel, secure), token)
        .path("/")
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(secure)
}

fn prefix(secure: bool) -> &'static str {
    if secure { "__Host-party-" } else { "party-" }
}

fn cookie_name(channel: &str, secure: bool) -> String {
    format!("{}{channel}", prefix(secure))
}

fn valid_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
            }
        })
}

pub(super) fn valid_channel(channel: &str) -> bool {
    let mut parts = channel.split('.');
    match (parts.next(), parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("rooms"), Some(code), Some(instance), Some(admission), None) => {
            code.len() == 4
                && code.bytes().all(|byte| byte.is_ascii_uppercase())
                && valid_uuid(instance)
                && (admission == "host" || valid_uuid(admission))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selector_is_an_exact_room_admission_identity() {
        let host = "rooms.PLAY.0193fced-4f35-7000-8000-000000000001.host";
        assert!(valid_channel(host));
        assert_eq!(cookie_name(host, true), format!("__Host-party-{host}"));
        assert_eq!(cookie_name(host, false), format!("party-{host}"));
        assert!(valid_channel(
            "rooms.PLAY.0193fced-4f35-7000-8000-000000000001.0193fced-4f35-7000-8000-000000000002"
        ));
        for invalid in [
            "PLAY",
            "rooms.PLAY.instance.host",
            "rooms.PLAY.0193fced-4f35-7000-8000-000000000001.host.more",
        ] {
            assert!(!valid_channel(invalid));
        }
    }
}
