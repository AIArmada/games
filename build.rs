use std::{env, fmt::Write, fs, path::PathBuf};

#[path = "src/features/catalog/manifest.rs"]
mod game_manifest;

use game_manifest::{Manifest, Relationship, Timing};

struct PartyCartridge {
    id: String,
    version: String,
    path: PathBuf,
    player_range: (u8, u8),
    relationship: Relationship,
    timing: Timing,
}

fn write_generated(path: PathBuf, bytes: impl AsRef<[u8]>) {
    let bytes = bytes.as_ref();
    if fs::read(&path).is_ok_and(|existing| existing == bytes) {
        return;
    }
    fs::write(path, bytes).expect("write generated cartridge metadata");
}

fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
    println!("cargo::rerun-if-changed=database/schema");
    println!("cargo::rerun-if-changed=games");
    println!("cargo::rerun-if-changed=src/features/catalog/manifest.rs");
    println!("cargo::rerun-if-changed=resources/js/features/games/supported-locales.json");

    let mut entries: Vec<_> = fs::read_dir("games")
        .expect("read game directories")
        .collect::<Result<_, _>>()
        .expect("read game directory entry");
    entries.sort_by_key(|entry| entry.file_name());

    let mut games = Vec::new();
    let mut party = Vec::new();
    let mut native = String::new();
    for entry in entries {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let id = entry.file_name();
        let id = id.to_str().expect("game directory must be UTF-8");
        let manifest = path.join("game.json");
        let game = Manifest::parse(id, &fs::read_to_string(&manifest).expect("read game manifest"))
            .unwrap_or_else(|error| panic!("invalid game manifest {id}: {error}"));
        game.verify_files(&path)
            .unwrap_or_else(|error| panic!("invalid game files {id}: {error}"));
        if game.uses_wasm() {
            let module = format!("game_{}", id.replace('-', "_"));
            let rules = path.join("rules.rs").canonicalize().expect("native rule source");
            writeln!(native, "#[path = {:?}] mod {module};", rules.to_str().unwrap()).unwrap();
        }
        let supports_party = game.supports_party();
        if supports_party {
            party.push(PartyCartridge {
                id: id.to_owned(),
                version: game.version().to_owned(),
                path: path.join("party.rs").canonicalize().expect("party source"),
                player_range: game.party_player_range(),
                relationship: game.party_relationship().expect("party relationship"),
                timing: game.party_timing().expect("party timing"),
            });
        }
        games.push(game);
    }

    let output = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    write_generated(output.join("party.rs"), party_source(&party));
    write_generated(output.join("cartridge_rules.rs"), native);
    write_generated(
        output.join("catalog.json"),
        serde_json::to_vec(&games).expect("serialize catalog"),
    );
}

fn party_source(party: &[PartyCartridge]) -> String {
    let mut source = String::new();
    for PartyCartridge { id, path, .. } in party {
        let module = id.replace('-', "_");
        writeln!(source, "#[path = {:?}] mod game_{module};", path.to_str().unwrap()).unwrap();
        writeln!(
            source,
            "const _: () = assert!(game_{module}::TOTAL_DURATION_MS > 0 && game_{module}::TOTAL_DURATION_MS < super::MAX_ROOM_AGE * 1000);"
        )
        .unwrap();
    }
    source.push_str("#[derive(serde::Serialize, serde::Deserialize)] #[serde(tag = \"game\", content = \"state\", deny_unknown_fields)] pub enum PartyRound {\n");
    for (index, PartyCartridge { id, version, .. }) in party.iter().enumerate() {
        let module = id.replace('-', "_");
        let tag = format!("{id}@{version}");
        writeln!(
            source,
            "#[serde(rename = {tag:?})] Game{index}(game_{module}::PartyRound),"
        )
        .unwrap();
    }
    source.push_str("}\nimpl PartyRound {\n");
    source.push_str("pub fn eligible(players: usize) -> Vec<&'static str> { [\n");
    for cartridge in party {
        let id = &cartridge.id;
        let (min, max) = cartridge.player_range;
        writeln!(source, "({id:?}, {min}usize, {max}usize),").unwrap();
    }
    source.push_str(
        "].into_iter().filter_map(|(id, min, max)| (min..=max).contains(&players).then_some(id)).collect() }\n",
    );
    source.push_str("pub fn game(&self) -> &'static str { match self {\n");
    for (index, PartyCartridge { id, .. }) in party.iter().enumerate() {
        writeln!(source, "Self::Game{index}(_) => {id:?},").unwrap();
    }
    source.push_str("}}\n");

    for (method, field) in [("id", "id"), ("starts_at", "starts_at"), ("ends_at", "ends_at")] {
        writeln!(
            source,
            "pub fn {method}(&self) -> {} {{ match self {{",
            match field {
                "id" => "&str",
                _ => "i64",
            }
        )
        .unwrap();
        for index in 0..party.len() {
            writeln!(source, "Self::Game{index}(round) => round.{method}(),").unwrap();
        }
        source.push_str("}}\n");
    }

    source.push_str("pub fn tick(&mut self, now: i64) { match self {\n");
    for (index, cartridge) in party.iter().enumerate() {
        if cartridge.timing == Timing::Realtime {
            writeln!(source, "Self::Game{index}(round) => round.tick(now),").unwrap();
        } else {
            writeln!(source, "Self::Game{index}(_) => {{}}").unwrap();
        }
    }
    source.push_str("}}\n");

    source.push_str("fn completed_outcome(&self, scores: Vec<Score>) -> CompletedOutcome { match self {\n");
    for (index, cartridge) in party.iter().enumerate() {
        if cartridge.relationship == Relationship::Competitive {
            writeln!(
                source,
                "Self::Game{index}(_) => CompletedOutcome::Competitive {{ scores: completed_scores(scores) }},"
            )
            .unwrap();
        } else {
            writeln!(source, "Self::Game{index}(round) => round.completed_outcome(),").unwrap();
        }
    }
    source.push_str("}}\n");

    source.push_str("pub fn version(&self) -> &'static str { match self {\n");
    for (index, PartyCartridge { version, .. }) in party.iter().enumerate() {
        writeln!(source, "Self::Game{index}(_) => {version:?},").unwrap();
    }
    source.push_str("}}\n");

    source.push_str("pub fn duration(game: &str) -> Option<i64> { match game {\n");
    for PartyCartridge { id, .. } in party {
        let module = id.replace('-', "_");
        writeln!(source, "{id:?} => Some(game_{module}::TOTAL_DURATION_MS),").unwrap();
    }
    source.push_str("_ => None, }}\n");
    source.push_str("pub fn new(game: &str, id: String, now: i64, players: Vec<(String, u32)>, seed: u32) -> Option<Self> { if !Self::eligible(players.len()).contains(&game) || !valid_roster(&players) { return None; } match game {\n");
    for (index, PartyCartridge { id, .. }) in party.iter().enumerate() {
        let module = id.replace('-', "_");
        writeln!(
            source,
            "{id:?} => Some(Self::Game{index}(game_{module}::PartyRound::new(id, now, players, seed))),"
        )
        .unwrap();
    }
    source.push_str("_ => None, }}\n");
    source.push_str("pub fn new_resumable(game: &str, id: String, now: i64, deadline: i64, players: Vec<(String, u32)>, seed: u32) -> Option<Self> { if !Self::eligible(players.len()).contains(&game) || !valid_roster(&players) { return None; } match game {\n");
    for (index, cartridge) in party.iter().enumerate() {
        let module = cartridge.id.replace('-', "_");
        if cartridge.timing == Timing::TurnBased {
            writeln!(
                source,
                "{:?} => Some(Self::Game{index}(game_{module}::PartyRound::new_resumable(id, now, deadline, players, seed))),",
                cartridge.id
            )
            .unwrap();
        } else {
            writeln!(source, "{:?} => None,", cartridge.id).unwrap();
        }
    }
    source.push_str("_ => None, }}\n");
    source.push_str("pub fn resumable_progress(&self, opened_at: i64) -> Option<bool> { match self {\n");
    for (index, cartridge) in party.iter().enumerate() {
        if cartridge.timing == Timing::TurnBased {
            writeln!(
                source,
                "Self::Game{index}(round) => round.resumable_progress(opened_at),"
            )
            .unwrap();
        } else {
            writeln!(source, "Self::Game{index}(_) => None,").unwrap();
        }
    }
    source.push_str("}}\n");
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
    for (index, PartyCartridge { id, .. }) in party.iter().enumerate() {
        writeln!(source, "Self::Game{index}(round) => round.view({id:?}, now, viewer),").unwrap();
    }
    source.push_str("}}\n}\n");
    source
}
