use laravel::http::middleware::PreventRequestForgery;
use laravel::prelude::*;

use crate::features::rooms;
use crate::http::handlers::games;

pub fn routes(route: &mut Router) {
    route.get("/", games::index);
    route.get("/party", rooms::http::page);
    route.get("/play/{slug}", games::show);

    route
        .fallback(async || laravel::abort(404))
        .without_middleware::<PreventRequestForgery>();
}
