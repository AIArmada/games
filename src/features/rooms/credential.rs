use laravel::cookie::{Cookie, SameSite};
use laravel::prelude::*;

use super::state::{Role, Room};

const HEADER: &str = "x-party-admission";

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

        let token = request.cookie(&cookie_name(channel, request.is_secure()))?;
        Some(Self {
            channel: channel.to_owned(),
            token,
        })
    }

    pub fn role(&self, room: &Room, now: i64) -> Option<Role> {
        room.role(&self.token, now)
            .filter(|role| room.channel(*role) == self.channel)
    }

    pub fn removal(&self, secure: bool) -> Cookie {
        cookie(&self.channel, "", secure)
    }
}

pub fn cookie(channel: &str, token: &str, secure: bool) -> Cookie {
    Cookie::new(cookie_name(channel, secure), token)
        .path("/")
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(secure)
}

fn cookie_name(channel: &str, secure: bool) -> String {
    let prefix = if secure { "__Host-party-" } else { "party-" };
    format!("{prefix}{channel}")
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

fn valid_channel(channel: &str) -> bool {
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
