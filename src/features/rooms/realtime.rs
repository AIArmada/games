use laravel::broadcast::{Broadcast, Channel, Channels};
use laravel::event::Event;
use laravel::prelude::*;

use super::{key, limits::Action, now_ms, state::Room};

#[derive(Event)]
#[event(broadcast(immediately))]
struct RoomChanged {
    channels: Vec<String>,
}

impl Broadcast for RoomChanged {
    fn broadcast_on(&self) -> laravel::Result<Vec<Channel>> {
        self.channels.iter().map(Channel::private).collect()
    }
}

pub async fn notify(mut channels: Vec<String>) {
    channels.sort_unstable();
    channels.dedup();
    if let Err(error) = (RoomChanged { channels }).dispatch().await {
        laravel::report(error);
    }
}

pub fn channels() -> Channels {
    let mut channels = Channels::default();
    channels.private("rooms.{code}.{instance}.{admission}", authorize);
    channels
}

async fn authorize(
    Params((code, instance, admission)): Params<(String, String, String)>,
    request: Request,
) -> laravel::Result<bool> {
    let Some(token) = request.bearer_token() else {
        return Ok(false);
    };
    let Ok(key) = key(&code) else {
        return Ok(false);
    };
    let Some(room): Option<Room> = laravel::cache::get(&key).await? else {
        return Ok(false);
    };
    let Some(role) = room.role(token, now_ms()) else {
        return Ok(false);
    };
    let channel = room.channel(role);
    if channel != format!("rooms.{code}.{instance}.{admission}") {
        return Ok(false);
    }

    Action::Subscribe.enforce(&channel).await?;
    Ok(room.role(token, now_ms()).is_some())
}
