use serde::de::{self, MapAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::{collections::BTreeMap, path::Path};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub id: String,
    version: String,
    #[serde(deserialize_with = "unique_modes")]
    modes: BTreeMap<Mode, Capability>,
    #[serde(deserialize_with = "unique_translations")]
    translations: BTreeMap<String, Translation>,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "kebab-case")]
enum Mode {
    Solo,
    Party,
    LocalDuel,
    LocalTurns,
    LocalSplit,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Capability {
    min_players: u8,
    max_players: u8,
    runtime: Runtime,
    renderer: Renderer,
    inputs: Vec<Input>,
    topology: Topology,
    display: Display,
    timing: Timing,
    relationship: Relationship,
    authority: Authority,
    result_eligibility: ResultEligibility,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Topology {
    Device,
    ServerRoom,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Display {
    Personal,
    Shared,
    SharedAndPersonal,
    Split,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Timing {
    TurnBased,
    Realtime,
    TimedRound,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Relationship {
    Solo,
    Competitive,
    Cooperative,
    Team,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Authority {
    Local,
    Server,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum ResultEligibility {
    PracticeOnly,
    PrivateSession,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Runtime {
    RustWasm,
    Typescript,
    RustServer,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Renderer {
    Dom,
    Webgl2,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum Input {
    Pointer,
    Keyboard,
    Touch,
    Gamepad,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Translation {
    title: String,
    description: String,
    category: String,
}

fn unique_modes<'de, D: Deserializer<'de>>(deserializer: D) -> Result<BTreeMap<Mode, Capability>, D::Error> {
    struct ModesVisitor;

    impl<'de> Visitor<'de> for ModesVisitor {
        type Value = BTreeMap<Mode, Capability>;

        fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str("a map of unique gameplay modes")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut entries: A) -> Result<Self::Value, A::Error> {
            let mut modes = BTreeMap::new();
            while let Some((mode, capability)) = entries.next_entry()? {
                if modes.insert(mode, capability).is_some() {
                    return Err(de::Error::custom("duplicate gameplay mode"));
                }
            }
            Ok(modes)
        }
    }

    deserializer.deserialize_map(ModesVisitor)
}

fn unique_translations<'de, D: Deserializer<'de>>(deserializer: D) -> Result<BTreeMap<String, Translation>, D::Error> {
    struct TranslationsVisitor;

    impl<'de> Visitor<'de> for TranslationsVisitor {
        type Value = BTreeMap<String, Translation>;

        fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str("a map of unique translations")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut entries: A) -> Result<Self::Value, A::Error> {
            let mut translations = BTreeMap::new();
            while let Some((locale, translation)) = entries.next_entry()? {
                if translations.insert(locale, translation).is_some() {
                    return Err(de::Error::custom("duplicate translation locale"));
                }
            }
            Ok(translations)
        }
    }

    deserializer.deserialize_map(TranslationsVisitor)
}

const SUPPORTED_LOCALES: &str = include_str!("../../../resources/js/features/games/supported-locales.json");

fn supported_locale_keys() -> Vec<String> {
    serde_json::from_str::<BTreeMap<String, String>>(SUPPORTED_LOCALES)
        .expect("supported locale registry is valid JSON")
        .into_keys()
        .collect()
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
        if manifest.modes.is_empty() {
            return Err("at least one gameplay capability is required".into());
        }
        if manifest.uses_typescript() && manifest.modes.values().any(|cap| cap.runtime != Runtime::Typescript) {
            return Err("TypeScript requires a device-only cartridge with one rules runtime".into());
        }
        for (mode, capability) in &manifest.modes {
            capability.validate(*mode)?;
        }
        if manifest.translations.keys().cloned().collect::<Vec<_>>() != supported_locale_keys() {
            return Err("translations must exactly match the supported locales".into());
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
        self.modes.contains_key(&Mode::Solo)
    }

    pub fn supports_local(&self) -> bool {
        self.modes.contains_key(&Mode::LocalDuel)
            || self.modes.contains_key(&Mode::LocalTurns)
            || self.modes.contains_key(&Mode::LocalSplit)
    }

    pub fn supports_browser(&self) -> bool {
        self.supports_solo() || self.supports_local()
    }

    pub fn uses_wasm(&self) -> bool {
        self.supports_browser() && !self.uses_typescript()
    }

    fn uses_typescript(&self) -> bool {
        self.modes.values().any(|cap| cap.runtime == Runtime::Typescript)
    }

    pub fn supports_party(&self) -> bool {
        self.party_timing().is_some()
    }

    pub fn party_timing(&self) -> Option<Timing> {
        self.modes.get(&Mode::Party).map(|mode| mode.timing)
    }

    pub fn party_relationship(&self) -> Option<Relationship> {
        self.modes.get(&Mode::Party).map(|mode| mode.relationship)
    }

    pub fn party_player_range(&self) -> (u8, u8) {
        let party = self.modes.get(&Mode::Party).expect("party capability required");
        (party.min_players, party.max_players)
    }

    pub fn verify_files(&self, directory: &Path) -> Result<(), String> {
        if !directory.join("thumbnail.svg").is_file() {
            return Err("missing required cartridge file: thumbnail.svg".into());
        }
        if self.uses_wasm() && !directory.join("rules.rs").is_file() {
            return Err("missing required cartridge file: rules.rs".into());
        }
        for name in ["rules.ts", "rules.test.mjs"] {
            if directory.join(name).is_file() != self.uses_typescript() {
                return Err(format!("TypeScript rules entrypoint does not match manifest: {name}"));
            }
        }
        if self.uses_typescript() && directory.join("rules.rs").is_file() {
            return Err("unexpected Rust rules for TypeScript cartridge".into());
        }
        if !self.uses_wasm() && directory.join("rules.wasm").is_file() {
            return Err("unexpected rules.wasm".into());
        }
        for name in ["wasm.rs", "wasm.ts", "wasm.test.mjs"] {
            if directory.join(name).is_file() != self.uses_wasm() {
                return Err(format!("browser rules entrypoint does not match manifest: {name}"));
            }
        }
        for name in ["Game.tsx", "browser.test.mjs"] {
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

impl Capability {
    fn validate(&self, mode: Mode) -> Result<(), String> {
        let range = match mode {
            Mode::Solo => self.min_players == 1 && self.max_players == 1,
            Mode::LocalDuel | Mode::LocalTurns | Mode::LocalSplit => self.min_players == 2 && self.max_players == 2,
            Mode::Party => {
                (1..=8).contains(&self.min_players)
                    && (2..=8).contains(&self.max_players)
                    && self.min_players <= self.max_players
            }
        };
        let browser = mode != Mode::Party;
        let timing = match mode {
            Mode::LocalDuel | Mode::LocalSplit => self.timing == Timing::Realtime,
            Mode::LocalTurns => self.timing == Timing::TurnBased,
            Mode::Solo | Mode::Party => true,
        };
        let display = match mode {
            Mode::Solo => Display::Personal,
            Mode::LocalDuel | Mode::LocalTurns => Display::Shared,
            Mode::Party => Display::SharedAndPersonal,
            Mode::LocalSplit => Display::Split,
        };
        if !range
            || !timing
            || self.display != display
            || (self.relationship == Relationship::Solo) != (mode == Mode::Solo)
            || (self.relationship == Relationship::Cooperative
                && (mode != Mode::Party || self.min_players < 2 || self.timing != Timing::TurnBased))
            || (self.relationship == Relationship::Team
                && (mode != Mode::Party
                    || self.min_players != 4
                    || self.max_players != 4
                    || self.timing != Timing::TurnBased))
            || (self.runtime == Runtime::RustServer) != (mode == Mode::Party)
            || (self.authority == Authority::Local) != browser
            || (self.topology == Topology::Device) != browser
            || (self.result_eligibility == ResultEligibility::PracticeOnly) != browser
            || self.inputs.is_empty()
            || !unique(&self.inputs)
            || (self.inputs.contains(&Input::Gamepad) && mode != Mode::LocalDuel)
        {
            return Err("invalid per-mode gameplay capability".into());
        }
        Ok(())
    }
}
