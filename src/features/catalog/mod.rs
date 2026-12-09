mod manifest;

use std::sync::OnceLock;

pub use manifest::{Manifest, Relationship, Timing};

static CATALOG: OnceLock<Vec<Manifest>> = OnceLock::new();

pub fn games() -> &'static [Manifest] {
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/catalog.json")))
            .expect("build-validated game catalog")
    })
}

pub fn find(slug: &str) -> Option<&'static Manifest> {
    games().iter().find(|game| game.id == slug)
}
