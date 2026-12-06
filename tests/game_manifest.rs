use app::features::catalog::{self, Manifest};
use serde_json::{Value, json};
use std::{fs, path::Path};

fn valid() -> Value {
    json!({
        "id": "test-game",
        "version": "0.1.0",
        "modes": ["solo"],
        "minPlayers": 1,
        "maxPlayers": 1,
        "runtime": "rust-wasm",
        "renderer": "dom",
        "inputs": ["keyboard", "touch"],
        "translations": {
            "en": { "title": "Game", "description": "Play", "category": "Puzzle" },
            "ms": { "title": "Permainan", "description": "Main", "category": "Teka-teki" }
        }
    })
}

#[test]
fn rejects_invalid_manifest_fields() {
    for (field, invalid) in [
        ("id", json!("other")),
        ("version", json!("1.02.0")),
        ("modes", json!([])),
        ("modes", json!(["solo", "solo"])),
        ("modes", json!(["solo", "unknown"])),
        ("modes", json!(["party"])),
        ("minPlayers", json!(0)),
        ("maxPlayers", json!(9)),
        ("runtime", json!("unknown")),
        ("renderer", json!("unknown")),
        ("inputs", json!([])),
        ("inputs", json!(["touch", "touch"])),
        ("inputs", json!(["unknown"])),
        ("translations", json!({})),
    ] {
        let mut manifest = valid();
        manifest[field] = invalid;
        assert!(Manifest::parse("test-game", &manifest.to_string()).is_err(), "{field}");
    }
    let mut manifest = valid();
    manifest["translations"]["ms"]["title"] = json!(" ");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    let mut manifest = valid();
    manifest["legacy"] = json!(true);
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
}

#[test]
fn party_declaration_requires_supported_player_range() {
    let mut party = valid();
    party["modes"] = json!(["solo", "party"]);
    party["maxPlayers"] = json!(4);
    assert_eq!(
        Manifest::parse("test-game", &party.to_string())
            .unwrap()
            .party_player_range(),
        (1, 4)
    );
    party["minPlayers"] = json!(2);
    assert_eq!(
        Manifest::parse("test-game", &party.to_string())
            .unwrap()
            .party_player_range(),
        (2, 4)
    );
    for (min, max) in [(0, 4), (5, 4), (9, 9), (1, 1)] {
        party["minPlayers"] = json!(min);
        party["maxPlayers"] = json!(max);
        assert!(Manifest::parse("test-game", &party.to_string()).is_err());
    }
    let mut manifest = valid();
    manifest["modes"] = json!(["solo", "party"]);
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    manifest["maxPlayers"] = json!(8);
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert!(parsed.supports_party());
    assert_eq!(parsed.id, "test-game");
    let serialized = serde_json::to_value(parsed).unwrap();
    assert_eq!(serialized, manifest);
}

#[test]
fn local_duel_requires_browser_rules_and_owned_entrypoints() {
    let mut manifest = valid();
    manifest["modes"] = json!(["local-duel"]);
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    manifest["modes"] = json!(["solo", "local-duel"]);
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert!(parsed.supports_local());
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("games");
    assert!(parsed.verify_files(&directory.join("number-trail")).is_err());
    assert!(catalog::find("fast-tap").unwrap().supports_local());
    assert!(catalog::find("memory-match").unwrap().supports_local());
    manifest["modes"] = json!(["local-turns"]);
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    manifest["modes"] = json!(["solo", "local-turns"]);
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert!(parsed.verify_files(&directory.join("memory-match")).is_ok());
}

#[test]
fn validates_actual_cartridges_and_rejects_mismatched_entrypoints() {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("games");
    let mut count = 0;
    for entry in fs::read_dir(&directory).unwrap() {
        let entry = entry.unwrap();
        if !entry.path().is_dir() {
            continue;
        }
        let id = entry.file_name();
        let id = id.to_str().unwrap();
        let json = fs::read_to_string(entry.path().join("game.json")).unwrap();
        let manifest = Manifest::parse(id, &json).unwrap();
        manifest.verify_files(&entry.path()).unwrap();
        let runtime = catalog::find(id).expect("discovered manifest");
        assert_eq!(
            serde_json::to_value(runtime).unwrap(),
            serde_json::from_str::<Value>(&json).unwrap(),
            "{id}"
        );
        count += 1;
    }
    assert_eq!(catalog::games().len(), count);
    let mut manifest = valid();
    manifest["id"] = json!("memory-match");
    let solo = Manifest::parse("memory-match", &manifest.to_string()).unwrap();
    assert!(solo.verify_files(&directory.join("missing")).is_err());
    assert!(solo.verify_files(&directory.join("fast-tap")).is_err());
    manifest["modes"] = json!(["solo", "party"]);
    manifest["maxPlayers"] = json!(8);
    let party = Manifest::parse("memory-match", &manifest.to_string()).unwrap();
    assert!(party.verify_files(&directory.join("memory-match")).is_err());
}

#[test]
fn party_only_manifest_uses_server_runtime_without_solo_entrypoints() {
    let mut party = valid();
    party["modes"] = json!(["party"]);
    party["minPlayers"] = json!(2);
    party["maxPlayers"] = json!(4);
    assert!(Manifest::parse("test-game", &party.to_string()).is_err());
    party["runtime"] = json!("rust-server");
    let parsed = Manifest::parse("test-game", &party.to_string()).unwrap();
    assert!(!parsed.supports_solo());
    assert!(parsed.supports_party());
    assert_eq!(parsed.party_player_range(), (2, 4));
    party["modes"] = json!(["solo", "party"]);
    assert!(Manifest::parse("test-game", &party.to_string()).is_err());
}
