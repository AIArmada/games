use super::api::Credential;
use super::state::{Role, Room};

impl Credential {
    pub(super) fn role(&self, room: &Room, now: i64) -> Option<Role> {
        room.role(&self.token, now)
            .filter(|role| room.channel(*role) == self.channel)
    }

}
