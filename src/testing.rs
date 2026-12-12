use laravel::Application;
use laravel::foundation::ApplicationBuilder;

pub fn create() -> Application {
    configure().create()
}

pub fn create_without_database() -> Application {
    configure_without_database().create()
}

fn base() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_envs([
            ("APP_ENV", "testing"),
            ("APP_DEBUG", "true"),
            ("BCRYPT_ROUNDS", "4"),
            ("BROADCAST_CONNECTION", "discard"),
            ("CACHE_STORE", "memory"),
            ("FEATURE_STORE", "memory"),
            ("INERTIA_SSR", "false"),
            ("MAIL_MAILER", "log"),
            ("OTEL_SDK_DISABLED", "true"),
            ("QUEUE_CONNECTION", "sync"),
            ("SEARCH_ENGINE", "database"),
            ("SESSION_DRIVER", "memory"),
            ("GOOGLE_CLIENT_ID", "test-google-client"),
            ("GOOGLE_CLIENT_SECRET", "test-google-secret"),
            ("SMS_SENDER", "log"),
            ("WORKFLOW_STORE", "memory"),
        ])
        .with_env("ROOM_REDIS_NAMESPACE", format!("test-{}", laravel::str::random(24)))
}

pub fn configure() -> ApplicationBuilder {
    base().refresh_database()
}

pub fn configure_without_database() -> ApplicationBuilder {
    base()
}
