use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::features::catalog;

pub async fn index() -> Page {
    inertia::render("Games/Index", props! { games => catalog::games() })
}

pub async fn show(Params(slug): Params<String>) -> laravel::Result<Page> {
    let game = catalog::find(&slug)
        .filter(|game| {
            game["modes"]
                .as_array()
                .is_some_and(|modes| modes.iter().any(|mode| mode == "solo"))
        })
        .ok_or_else(|| laravel::abort(404))?;

    Ok(inertia::render("Games/Play", props! { game }))
}
