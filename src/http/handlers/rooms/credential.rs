use laravel::cookie::{Cookie, SameSite};
use laravel::prelude::*;

use crate::features::rooms::api::{self as rooms, Credential, valid_channel};
use std::collections::BTreeSet;

const HEADER: &str = "x-party-admission";
const MAX_ACTIVE: usize = 8;
const MAX_PRESENTED: usize = 32;

pub fn from_request(request: &Request) -> Option<Credential> {
    let headers = request.headers().get_all(HEADER);
    let mut values = headers.iter();
    let channel = values.next()?.to_str().ok()?;
    if values.next().is_some() || !valid_channel(channel) {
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
    Credential::new(channel.to_owned(), token)
}

pub fn removal(credential: &Credential, secure: bool) -> Cookie {
    cookie(credential.channel(), "", secure)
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
            let credential = request
                .cookie(&cookie_name(&channel, secure))
                .and_then(|token| Credential::new(channel.clone(), token));
            let live = if let Some(credential) = credential {
                rooms::is_live(&credential).await?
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
