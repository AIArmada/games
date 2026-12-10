use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::features::catalog::api as catalog;

pub async fn index() -> Page {
    inertia::render("Games/Index", props! { games => catalog::games() })
}

pub async fn show(Params(slug): Params<String>) -> laravel::Result<Page> {
    let game = catalog::find(&slug)
        .filter(|game| game.supports_browser())
        .ok_or_else(|| laravel::abort(404))?;

    Ok(inertia::render("Games/Play", props! { game }))
}
