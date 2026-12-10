use laravel::http::{Next, middleware};
use laravel::prelude::*;

use crate::config::browser::BrowserRealtime;
use crate::features::infrastructure::api as infrastructure;

#[middleware]
pub async fn secure_browser(request: Request, next: Next) -> Response {
    let config = laravel::config();
    let development_assets = config.app.env.is_local() && config.app.public_path("hot").is_file();
    let mut response = next
        .run(request)
        .await
        .with_header("cache-control", "private, no-store")
        .with_header("referrer-policy", "no-referrer")
        .with_header("x-frame-options", "DENY");
    if !development_assets {
        let mut connections = "'self'".to_owned();
        let allow_insecure = infrastructure::permits_insecure_transport();
        if let Some(origin) = config.section::<BrowserRealtime>().websocket_origin(allow_insecure) {
            connections.push(' ');
            connections.push_str(&origin);
        }
        let policy = format!(
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src {connections}; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'"
        );
        response = response.with_header("content-security-policy", policy);
    }

    response
}
