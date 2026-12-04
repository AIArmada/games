use std::{env, fs, path::PathBuf};

use serde_json::Value;

fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
    println!("cargo::rerun-if-changed=database/schema");
    println!("cargo::rerun-if-changed=games");

    let mut entries: Vec<_> = fs::read_dir("games")
        .expect("read game directories")
        .collect::<Result<_, _>>()
        .expect("read game directory entry");
    entries.sort_by_key(|entry| entry.file_name());

    let mut games = Vec::new();
    let mut party = Vec::new();
    for entry in entries {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let id = entry.file_name();
        let id = id.to_str().expect("game directory must be UTF-8");
        assert!(
            !id.is_empty()
                && id.split('-').all(|part| {
                    !part.is_empty()
                        && part
                            .bytes()
                            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
                }),
            "invalid game slug: {id}"
        );
        let manifest = path.join("game.json");
        let game: Value = serde_json::from_str(&fs::read_to_string(&manifest).expect("read game manifest"))
            .expect("parse game manifest");
        assert_eq!(game["id"].as_str(), Some(id), "manifest ID must match directory");
        assert!(path.join("Game.tsx").is_file(), "missing browser entrypoint: {id}");
        assert!(path.join("thumbnail.svg").is_file(), "missing thumbnail: {id}");
        for locale in ["en", "ms"] {
            for field in ["title", "description", "category"] {
                assert!(
                    game["translations"][locale][field]
                        .as_str()
                        .is_some_and(|text| !text.trim().is_empty()),
                    "missing {locale}.{field} for {id}"
                );
            }
        }
        assert!(game["modes"].as_array().is_some_and(|modes| !modes.is_empty()));
        let supports_party = game["modes"].as_array().unwrap().iter().any(|mode| mode == "party");
        assert_eq!(
            path.join("party.rs").is_file(),
            supports_party,
            "party rules must match manifest: {id}"
        );
        assert_eq!(
            path.join("Party.tsx").is_file(),
            supports_party,
            "party UI must match manifest: {id}"
        );
        if supports_party {
            party.push((
                id.to_owned(),
                path.join("party.rs").canonicalize().expect("party source"),
            ));
        }
        games.push(game);
    }

    let output = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    fs::write(output.join("party.rs"), party_source(&party)).expect("write party dispatch");
    fs::write(
        output.join("catalog.json"),
        serde_json::to_vec(&games).expect("serialize catalog"),
    )
    .expect("write game catalog");
}

fn party_source(party: &[(String, PathBuf)]) -> String {
    use std::fmt::Write;

    let mut source = String::new();
    for (index, (_, path)) in party.iter().enumerate() {
        writeln!(source, "#[path = {:?}] mod game_{index};", path.to_str().unwrap()).unwrap();
    }
    source.push_str("#[derive(serde::Serialize, serde::Deserialize)] #[serde(tag = \"game\", content = \"state\")] pub enum PartyRound {\n");
    for (index, (id, _)) in party.iter().enumerate() {
        writeln!(
            source,
            "#[serde(rename = {id:?})] Game{index}(game_{index}::PartyRound),"
        )
        .unwrap();
    }
    source.push_str("}\nimpl PartyRound {\n");
    source.push_str("pub fn duration(game: &str) -> Option<i64> { match game {\n");
    for (index, (id, _)) in party.iter().enumerate() {
        writeln!(source, "{id:?} => Some(game_{index}::TOTAL_DURATION_MS),").unwrap();
    }
    source.push_str("_ => None, }}\n");
    source.push_str("pub fn new(game: &str, id: String, now: i64, players: Vec<(String, u32)>, seed: u32) -> Option<Self> { match game {\n");
    for (index, (id, _)) in party.iter().enumerate() {
        writeln!(
            source,
            "{id:?} => Some(Self::Game{index}(game_{index}::PartyRound::new(id, now, players, seed))),"
        )
        .unwrap();
    }
    source.push_str("_ => None, }}\n");
    source.push_str("pub fn active(&self, now: i64) -> bool { match self {\n");
    for index in 0..party.len() {
        writeln!(source, "Self::Game{index}(round) => round.active(now),").unwrap();
    }
    source.push_str("}}\n");
    source.push_str(
        "pub fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool { match self {\n",
    );
    for index in 0..party.len() {
        writeln!(
            source,
            "Self::Game{index}(round) => round.input(id, player, sequence, value, now),"
        )
        .unwrap();
    }
    source.push_str("}}\n");
    source.push_str("pub fn view(&self, now: i64, viewer: Option<&str>) -> RoundView { match self {\n");
    for (index, (id, _)) in party.iter().enumerate() {
        writeln!(source, "Self::Game{index}(round) => round.view({id:?}, now, viewer),").unwrap();
    }
    source.push_str("}}\n}\n");
    source
}
