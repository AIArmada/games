use laravel::broadcast::{Broadcast, Channel};
use laravel::event::Event;

use super::{api::Credential, limits::Action, now_ms};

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

pub(super) async fn authorize(
    code: &str,
    instance: &str,
    admission: &str,
    credential: &Credential,
) -> laravel::Result<bool> {
    let Ok(key) = super::persistence::room_key(code) else {
        return Ok(false);
    };
    let Some(room) = super::persistence::read(&key).await? else {
        return Ok(false);
    };
    let Some(role) = credential.role(&room, now_ms()) else {
        return Ok(false);
    };
    let channel = room.channel(role);
    if channel != format!("rooms.{code}.{instance}.{admission}") {
        return Ok(false);
    }

    Action::Subscribe.enforce(&channel).await?;
    let Some(room) = super::persistence::read(&key).await? else {
        return Ok(false);
    };
    Ok(credential.role(&room, now_ms()).is_some())
}
