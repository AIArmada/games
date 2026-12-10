use laravel::config::Section;
use laravel::rate_limit::{self, Limit};

pub enum Action {
    Join,
    Read,
    Manage,
    Input,
    Subscribe,
}

impl Action {
    pub async fn enforce(self, admission: &str) -> laravel::Result<()> {
        let (bucket, limit) = match self {
            Self::Join => ("join", Limit::per_minute(16)),
            Self::Read => ("read", Limit::per_second(8)),
            Self::Manage => ("manage", Limit::per_minute(60)),
            Self::Input => ("input", Limit::per_second(40)),
            Self::Subscribe => ("subscribe", Limit::per_minute(12)),
        };

        rate_limit::attempt(&format!("party:{bucket}:{admission}"), limit).await??;
        Ok(())
    }
}

#[derive(Clone, Section)]
struct AdmissionLimits {
    #[env("ROOM_CREATE_PER_MINUTE", default = 60)]
    create_per_minute: u32,
    #[env("ROOM_JOIN_PER_MINUTE", default = 300)]
    join_per_minute: u32,
}

pub enum AdmissionAction {
    Create,
    Join,
}

impl AdmissionAction {
    pub async fn enforce(self) -> laravel::Result<()> {
        let config = laravel::config();
        let limits = config.section::<AdmissionLimits>();
        let (bucket, maximum) = match self {
            Self::Create => ("create", limits.create_per_minute),
            Self::Join => ("join", limits.join_per_minute),
        };
        if maximum == 0 {
            return Err(laravel::abort(503));
        }
        let key = format!("{}:party:admission:{bucket}", super::storage::namespace());
        rate_limit::attempt(&key, Limit::per_minute(maximum)).await??;
        Ok(())
    }
}
