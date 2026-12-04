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
        games.push(game);
    }

    let output = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR"));
    fs::write(
        output.join("catalog.json"),
        serde_json::to_vec(&games).expect("serialize catalog"),
    )
    .expect("write game catalog");
}
