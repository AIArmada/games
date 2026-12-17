use serde::{Deserialize, Serialize};

use super::{Score, valid_roster};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct TurnOrder {
    #[serde(deserialize_with = "deserialize_players")]
    players: Vec<Participant>,
    sequence: u32,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Participant {
    id: String,
    number: u32,
}

fn deserialize_players<'de, D>(deserializer: D) -> Result<Vec<Participant>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let players = Vec::<Participant>::deserialize(deserializer)?;
    let roster: Vec<_> = players
        .iter()
        .map(|player| (player.id.clone(), player.number))
        .collect();
    if players.is_empty() || !valid_roster(&roster) || !players.windows(2).all(|pair| pair[0].number < pair[1].number) {
        return Err(serde::de::Error::custom("invalid turn roster"));
    }
    Ok(players)
}

impl TurnOrder {
    pub(super) fn new(mut players: Vec<(String, u32)>) -> Self {
        players.sort_by_key(|(_, number)| *number);
        assert!(!players.is_empty(), "nonempty validated roster");
        Self {
            players: players
                .into_iter()
                .map(|(id, number)| Participant { id, number })
                .collect(),
            sequence: 0,
        }
    }

    fn current_index(&self) -> usize {
        self.sequence as usize % self.players.len()
    }

    pub(super) fn current_number(&self) -> u32 {
        self.players[self.current_index()].number
    }

    pub(super) fn next_sequence(&self) -> u32 {
        self.sequence.saturating_add(1)
    }

    pub(super) fn sequence(&self) -> u32 {
        self.sequence
    }

    pub(super) fn contains(&self, player: &str) -> bool {
        self.players.iter().any(|entry| entry.id == player)
    }

    pub(super) fn can_act(&self, viewer: Option<&str>) -> bool {
        viewer == Some(self.players[self.current_index()].id.as_str())
    }

    pub(super) fn advance(&mut self, player: &str, sequence: u32) -> bool {
        if !self.can_act(Some(player)) || self.sequence.checked_add(1) != Some(sequence) {
            return false;
        }
        self.sequence = sequence;
        true
    }

    pub(super) fn scores(&self, score: u32) -> Vec<Score> {
        self.players
            .iter()
            .enumerate()
            .map(|(index, player)| {
                let first = index as u32 + 1;
                let sequence = if self.sequence < first {
                    0
                } else {
                    self.sequence - (self.sequence - first) % self.players.len() as u32
                };
                Score {
                    id: player.id.clone(),
                    number: player.number,
                    sequence,
                    score,
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turn_order_is_server_owned_and_survives_restore() {
        let mut turns = TurnOrder::new(vec![("b".into(), 4), ("a".into(), 2), ("c".into(), 7)]);
        assert_eq!(turns.current_number(), 2);
        assert!(!turns.advance("b", 1));
        assert!(!turns.advance("a", 2));
        assert!(turns.advance("a", 1));
        assert!(!turns.advance("a", 2));
        assert!(!turns.advance("b", 1));
        assert!(turns.advance("b", 2));
        let stored = serde_json::to_value(&turns).unwrap();
        let mut restored: TurnOrder = serde_json::from_value(stored.clone()).unwrap();
        assert_eq!(restored.current_number(), 7);
        assert!(restored.advance("c", 3));
        assert_eq!(restored.current_number(), 2);
        assert_eq!(restored.next_sequence(), 4);
        assert!(restored.scores(3).iter().all(|score| score.score == 3));
        assert!(restored.advance("a", 4));
        assert_eq!(restored.current_number(), 4);
        assert_eq!(
            restored
                .scores(3)
                .iter()
                .map(|score| score.sequence)
                .collect::<Vec<_>>(),
            [4, 2, 3]
        );
        assert!(stored.get("next").is_none());
        assert!(stored["players"][0].get("sequence").is_none());
        for players in [
            serde_json::json!([]),
            serde_json::json!([{"id": "a", "number": 2}, {"id": "a", "number": 4}]),
            serde_json::json!([{"id": "a", "number": 2}, {"id": "b", "number": 2}]),
            serde_json::json!([{"id": "a", "number": 4}, {"id": "b", "number": 2}]),
            serde_json::json!([{"id": "", "number": 2}]),
            serde_json::json!([{"id": "a", "number": 9}]),
            serde_json::json!([{"id": "a", "number": 2, "sequence": 1}]),
        ] {
            let mut invalid = stored.clone();
            invalid["players"] = players;
            assert!(serde_json::from_value::<TurnOrder>(invalid).is_err());
        }
        let mut invalid = stored.clone();
        invalid["next"] = serde_json::json!(1);
        assert!(serde_json::from_value::<TurnOrder>(invalid).is_err());
        let mut exhausted = stored;
        exhausted["sequence"] = serde_json::json!(u32::MAX);
        let mut exhausted: TurnOrder = serde_json::from_value(exhausted).unwrap();
        assert_eq!(exhausted.next_sequence(), u32::MAX);
        assert!(!exhausted.advance("a", u32::MAX));
    }
}
