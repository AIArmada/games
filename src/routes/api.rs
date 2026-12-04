use laravel::prelude::*;

use crate::features::catalog;

pub fn routes(route: &mut Router) {
    route.get("/games", async || Json(catalog::games()));

    route.fallback(async || laravel::abort(404));
}
