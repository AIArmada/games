use laravel::config::cache::StoreConfig;

pub fn permits_insecure_transport() -> bool {
    matches!(laravel::config().app.env.as_str(), "local" | "testing")
}

pub fn shared_room_runtime_ready() -> bool {
    let config = laravel::config();
    config.session.domain.is_none()
        && (config.app.env.as_str() == "testing"
            || matches!(
                config.cache.stores.get(&config.cache.default),
                Some(StoreConfig::Redis(_))
            ))
}
