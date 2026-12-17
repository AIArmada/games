use app::features::catalog::{self, Manifest, Relationship};
use serde_json::{Value, json};
use std::{fs, path::Path};

fn capability(mode: &str) -> Value {
    let solo = mode == "solo";
    let browser = mode != "party";
    json!({
        "minPlayers": if solo || !browser { 1 } else { 2 },
        "maxPlayers": if solo { 1 } else if browser { 2 } else { 4 },
        "runtime": if browser { "rust-wasm" } else { "rust-server" },
        "renderer": "dom",
        "inputs": ["keyboard", "touch"],
        "topology": if browser { "device" } else { "server-room" },
        "display": if solo { "personal" } else if mode == "local-split" { "split" } else if browser { "shared" } else { "shared-and-personal" },
        "timing": if matches!(mode, "local-duel" | "local-split") { "realtime" } else { "turn-based" },
        "relationship": if solo { "solo" } else { "competitive" },
        "authority": if browser { "local" } else { "server" },
        "resultEligibility": if browser { "practice-only" } else { "private-session" }
    })
}

fn valid() -> Value {
    json!({
        "id": "test-game",
        "version": "0.1.0",
        "modes": { "solo": capability("solo") },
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
        ("modes", json!({})),
        ("modes", json!(["solo"])),
        ("modes", json!({"unknown": capability("solo")})),
        ("translations", json!({})),
        ("minPlayers", json!(1)),
        ("runtime", json!("rust-wasm")),
        ("legacy", json!(true)),
    ] {
        let mut manifest = valid();
        manifest[field] = invalid;
        assert!(Manifest::parse("test-game", &manifest.to_string()).is_err(), "{field}");
    }
    for (field, invalid) in [
        ("minPlayers", json!(0)),
        ("maxPlayers", json!(9)),
        ("runtime", json!("rust-server")),
        ("renderer", json!("unknown")),
        ("inputs", json!([])),
        ("inputs", json!(["touch", "touch"])),
        ("inputs", json!(["unknown"])),
        ("inputs", json!(["gamepad"])),
        ("topology", json!("server-room")),
        ("authority", json!("server")),
        ("display", json!("shared")),
        ("relationship", json!("competitive")),
        ("resultEligibility", json!("private-session")),
        ("timing", json!("unknown")),
        ("obsolete", json!(true)),
    ] {
        let mut manifest = valid();
        manifest["modes"]["solo"][field] = invalid;
        assert!(Manifest::parse("test-game", &manifest.to_string()).is_err(), "{field}");
    }
    let text = valid().to_string();
    let duplicate = text.replace("\"modes\":{", &format!("\"modes\":{{\"solo\":{},", capability("solo")));
    assert!(Manifest::parse("test-game", &duplicate).is_err());
    let mut manifest = valid();
    manifest["modes"]["solo"].as_object_mut().unwrap().remove("timing");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    let mut manifest = valid();
    manifest["translations"]["ms"]["title"] = json!(" ");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
}

#[test]
fn supported_locale_translations_are_exact_unique_and_roundtrip() {
    let manifest = valid();
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert_eq!(serde_json::to_value(parsed).unwrap(), manifest);

    let mut reordered = valid();
    let en = reordered["translations"]["en"].clone();
    reordered["translations"].as_object_mut().unwrap().remove("en");
    reordered["translations"]["en"] = en;
    assert!(Manifest::parse("test-game", &reordered.to_string()).is_ok());

    for locale in ["en", "ms"] {
        let mut manifest = valid();
        manifest["translations"].as_object_mut().unwrap().remove(locale);
        assert!(
            Manifest::parse("test-game", &manifest.to_string()).is_err(),
            "missing {locale}"
        );
    }
    for locale in ["zh-Hans", "ta", "EN", "en-US", "ms-MY", " en", "ms ", ""] {
        let mut manifest = valid();
        manifest["translations"][locale] = manifest["translations"]["en"].clone();
        assert!(
            Manifest::parse("test-game", &manifest.to_string()).is_err(),
            "extra {locale:?}"
        );
    }
    for (remove, add) in [("en", "EN"), ("en", "en-US"), ("ms", "MS"), ("ms", "ms-MY")] {
        let mut manifest = valid();
        let translation = manifest["translations"][remove].clone();
        manifest["translations"].as_object_mut().unwrap().remove(remove);
        manifest["translations"][add] = translation;
        assert!(
            Manifest::parse("test-game", &manifest.to_string()).is_err(),
            "{add} replaces {remove}"
        );
    }
    for locale in ["en", "ms"] {
        for field in ["title", "description", "category"] {
            for blank in ["", " "] {
                let mut manifest = valid();
                manifest["translations"][locale][field] = json!(blank);
                assert!(
                    Manifest::parse("test-game", &manifest.to_string()).is_err(),
                    "blank {field} for {locale}"
                );
            }
        }
    }
    let text = valid().to_string();
    for locale in ["en", "ms"] {
        let translation = valid()["translations"][locale].to_string();
        let duplicate = text.replace(
            "\"translations\":{",
            &format!("\"translations\":{{\"{locale}\":{translation},"),
        );
        assert_ne!(duplicate, text);
        let error = Manifest::parse("test-game", &duplicate).err().unwrap();
        assert!(
            error.contains("duplicate translation locale"),
            "duplicate {locale}: {error}"
        );
    }
}

#[test]
fn per_mode_player_ranges_are_independent() {
    let mut manifest = valid();
    manifest["modes"]["party"] = capability("party");
    manifest["modes"]["local-duel"] = capability("local-duel");
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert_eq!(parsed.party_player_range(), (1, 4));
    assert!(parsed.supports_solo());
    assert!(parsed.supports_local());
    assert!(parsed.supports_party());
    assert_eq!(serde_json::to_value(parsed).unwrap(), manifest);

    for (min, max) in [(0, 4), (5, 4), (9, 9), (1, 1)] {
        manifest["modes"]["party"]["minPlayers"] = json!(min);
        manifest["modes"]["party"]["maxPlayers"] = json!(max);
        assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    }
    let mut manifest = valid();
    manifest["modes"]["local-duel"] = capability("local-duel");
    manifest["modes"]["local-duel"]["maxPlayers"] = json!(8);
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
}

#[test]
fn cooperative_capability_requires_a_server_turn_based_group() {
    let mut manifest = valid();
    manifest["modes"]["party"] = capability("party");
    manifest["modes"]["party"]["relationship"] = json!("cooperative");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    manifest["modes"]["party"]["minPlayers"] = json!(2);
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert_eq!(parsed.party_relationship(), Some(Relationship::Cooperative));
    manifest["modes"]["party"]["timing"] = json!("realtime");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    let mut manifest = valid();
    manifest["modes"]["local-turns"] = capability("local-turns");
    manifest["modes"]["local-turns"]["relationship"] = json!("cooperative");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
}

#[test]
fn team_capability_requires_a_fixed_balanced_server_roster() {
    let mut manifest = valid();
    manifest["modes"]["party"] = capability("party");
    manifest["modes"]["party"]["relationship"] = json!("team");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    manifest["modes"]["party"]["minPlayers"] = json!(4);
    let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
    assert_eq!(parsed.party_relationship(), Some(Relationship::Team));
    manifest["modes"]["party"]["maxPlayers"] = json!(6);
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
    manifest["modes"]["party"]["maxPlayers"] = json!(4);
    manifest["modes"]["party"]["timing"] = json!("realtime");
    assert!(Manifest::parse("test-game", &manifest.to_string()).is_err());
}

#[test]
fn local_only_and_party_only_contracts_do_not_require_solo() {
    for mode in ["local-duel", "local-turns", "local-split", "party"] {
        let mut manifest = valid();
        manifest["modes"] = json!({(mode): capability(mode)});
        let parsed = Manifest::parse("test-game", &manifest.to_string()).unwrap();
        assert!(!parsed.supports_solo());
        assert_eq!(parsed.supports_browser(), mode != "party");
        assert_eq!(parsed.supports_local(), mode != "party");
        assert_eq!(parsed.supports_party(), mode == "party");
    }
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
    assert!(solo.verify_files(&directory.join("memory-match")).is_err());
    manifest["modes"]["local-turns"] = capability("local-turns");
    let local = Manifest::parse("memory-match", &manifest.to_string()).unwrap();
    assert!(local.verify_files(&directory.join("memory-match")).is_ok());
    manifest["modes"]["party"] = capability("party");
    let party = Manifest::parse("memory-match", &manifest.to_string()).unwrap();
    assert!(party.verify_files(&directory.join("memory-match")).is_err());
}

#[test]
fn typescript_rules_are_exclusive_to_device_only_cartridges() {
    let mut game = valid();
    game["modes"]["solo"]["runtime"] = json!("typescript");
    game["modes"]["solo"]["renderer"] = json!("webgl2");
    let parse = |game: &Value| Manifest::parse("test-game", &game.to_string());
    assert_eq!(serde_json::to_value(parse(&game).unwrap()).unwrap(), game);
    game["modes"]["local-turns"] = capability("local-turns");
    assert!(parse(&game).is_err());
    game["modes"]["local-turns"]["runtime"] = json!("typescript");
    assert!(parse(&game).unwrap().supports_browser());
    game["modes"]["party"] = capability("party");
    assert!(parse(&game).is_err());
    game["modes"]["party"]["runtime"] = json!("typescript");
    assert!(parse(&game).is_err());
    game["modes"].as_object_mut().unwrap().remove("party");
    game["modes"]["solo"]["renderer"] = json!("three");
    assert!(parse(&game).is_err());
}
