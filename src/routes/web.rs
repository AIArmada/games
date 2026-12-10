use laravel::auth::{Authenticate, RedirectIfAuthenticated};
use laravel::http::middleware::Throttle;
use laravel::prelude::*;

use crate::features::rooms;
use crate::http::handlers::{account, games};

pub fn routes(route: &mut Router) {
    route.get("/", games::index);
    route.get("/party", rooms::http::page);
    route.get("/play/{slug}", games::show);

    route.middleware(RedirectIfAuthenticated).group(|route| {
        route.get("/login", account::show);
        route
            .get("/auth/google/redirect", account::google_redirect)
            .middleware(Throttle::per_minute(10).bucket("google-login"));
        route
            .get("/auth/google/callback", account::google_callback)
            .middleware(Throttle::per_minute(20).bucket("google-callback"));
    });
    route.get("/account", account::dashboard).middleware(Authenticate);
    route.post("/logout", account::logout).middleware(Authenticate);

    route.fallback(async || laravel::abort(404));
}
