use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub id: String,
    version: String,
    modes: Vec<Mode>,
    min_players: u8,
    max_players: u8,
    runtime: Runtime,
    renderer: Renderer,
    inputs: Vec<Input>,
    translations: BTreeMap<String, Translation>,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Mode {
    Solo,
    Party,
    LocalDuel,
    LocalTurns,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Runtime {
    RustWasm,
    RustServer,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Renderer {
    Dom,
    Three,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Input {
    Pointer,
    Keyboard,
    Touch,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Translation {
    title: String,
    description: String,
    category: String,
}

fn unique<T: PartialEq>(values: &[T]) -> bool {
    values
        .iter()
        .enumerate()
        .all(|(index, value)| !values[..index].contains(value))
}

impl Manifest {
    pub fn parse(id: &str, json: &str) -> Result<Self, String> {
        let manifest: Self = serde_json::from_str(json).map_err(|error| error.to_string())?;
        if manifest.id != id
            || !id.split('-').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
            })
        {
            return Err("invalid or mismatched game ID".into());
        }

        let version: Vec<_> = manifest.version.split('.').collect();
        if version.len() != 3
            || version.iter().any(|part| {
                part.is_empty()
                    || (part.len() > 1 && part.starts_with('0'))
                    || !part.bytes().all(|byte| byte.is_ascii_digit())
                    || part.parse::<u32>().is_err()
            })
        {
            return Err("version must be major.minor.patch".into());
        }
        if manifest.modes.is_empty() || !unique(&manifest.modes) {
            return Err("modes must be nonempty and unique".into());
        }
        if manifest.supports_solo() != matches!(manifest.runtime, Runtime::RustWasm) {
            return Err("runtime must match declared solo support".into());
        }
        if manifest.supports_local() && !manifest.supports_solo() {
            return Err("local play requires browser rules and solo entrypoint".into());
        }
        let valid_player_range = if manifest.supports_party() {
            (1..=8).contains(&manifest.min_players)
                && (2..=8).contains(&manifest.max_players)
                && manifest.min_players <= manifest.max_players
        } else {
            manifest.min_players == 1 && manifest.max_players == 1
        };
        if !valid_player_range {
            return Err("invalid player range for declared modes".into());
        }
        if manifest.inputs.is_empty() || !unique(&manifest.inputs) {
            return Err("inputs must be nonempty and unique".into());
        }
        if !["en", "ms"]
            .iter()
            .all(|locale| manifest.translations.contains_key(*locale))
        {
            return Err("English and Malay translations are required".into());
        }
        for (locale, text) in &manifest.translations {
            if locale.trim().is_empty()
                || [&text.title, &text.description, &text.category]
                    .iter()
                    .any(|value| value.trim().is_empty())
            {
                return Err(format!("invalid translation: {locale}"));
            }
        }
        Ok(manifest)
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    pub fn supports_solo(&self) -> bool {
        self.modes.contains(&Mode::Solo)
    }

    pub fn supports_local(&self) -> bool {
        self.modes.contains(&Mode::LocalDuel) || self.modes.contains(&Mode::LocalTurns)
    }

    pub fn supports_party(&self) -> bool {
        self.modes.contains(&Mode::Party)
    }

    pub fn party_player_range(&self) -> (u8, u8) {
        (self.min_players, self.max_players)
    }

    pub fn verify_files(&self, directory: &Path) -> Result<(), String> {
        if !directory.join("thumbnail.svg").is_file() {
            return Err("missing required cartridge file: thumbnail.svg".into());
        }
        if self.supports_solo() && !directory.join("rules.rs").is_file() {
            return Err("missing required cartridge file: rules.rs".into());
        }
        for name in ["Game.tsx", "wasm.rs", "wasm.ts", "wasm.test.mjs", "browser.test.mjs"] {
            if directory.join(name).is_file() != self.supports_solo() {
                return Err(format!("solo entrypoint does not match manifest: {name}"));
            }
        }
        for name in ["Local.tsx", "local.test.mjs"] {
            if directory.join(name).is_file() != self.supports_local() {
                return Err(format!("local play entrypoint does not match manifest: {name}"));
            }
        }
        for name in ["party.rs", "Party.tsx", "party.test.mjs"] {
            if directory.join(name).is_file() != self.supports_party() {
                return Err(format!("party entrypoint does not match manifest: {name}"));
            }
        }
        Ok(())
    }
}
