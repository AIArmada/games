use std::sync::OnceLock;

use serde_json::Value;

static CATALOG: OnceLock<Vec<Value>> = OnceLock::new();

pub fn games() -> &'static [Value] {
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/catalog.json")))
            .expect("build-validated game catalog")
    })
}

pub fn find(slug: &str) -> Option<&'static Value> {
    games().iter().find(|game| game["id"].as_str() == Some(slug))
}
