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
