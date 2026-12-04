use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub struct RoundView {
    pub game: &'static str,
    pub id: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub next_refresh_at: Option<i64>,
    pub scores: Vec<Score>,
    pub data: Value,
}

#[derive(Serialize)]
pub struct Score {
    pub id: String,
    pub number: u32,
    pub score: u32,
    pub sequence: u32,
}

include!(concat!(env!("OUT_DIR"), "/party.rs"));
