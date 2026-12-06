use serde::{Deserialize, Serialize};

use super::Score;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct TurnOrder {
    players: Vec<Participant>,
    next: usize,
    sequence: u32,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Participant {
    id: String,
    number: u32,
    sequence: u32,
}

impl TurnOrder {
    pub(super) fn new(mut players: Vec<(String, u32)>) -> Self {
        players.sort_by_key(|(_, number)| *number);
        assert!(!players.is_empty(), "nonempty validated roster");
        Self {
            players: players
                .into_iter()
                .map(|(id, number)| Participant {
                    id,
                    number,
                    sequence: 0,
                })
                .collect(),
            next: 0,
            sequence: 0,
        }
    }

    pub(super) fn current_number(&self) -> u32 {
        self.players[self.next].number
    }

    pub(super) fn next_sequence(&self) -> u32 {
        self.sequence + 1
    }

    pub(super) fn contains(&self, player: &str) -> bool {
        self.players.iter().any(|entry| entry.id == player)
    }

    pub(super) fn can_act(&self, viewer: Option<&str>) -> bool {
        viewer == Some(self.players[self.next].id.as_str())
    }

    pub(super) fn advance(&mut self, player: &str, sequence: u32) -> bool {
        if !self.can_act(Some(player)) || sequence != self.next_sequence() {
            return false;
        }
        self.players[self.next].sequence = sequence;
        self.sequence = sequence;
        self.next = (self.next + 1) % self.players.len();
        true
    }

    pub(super) fn scores(&self, score: u32) -> Vec<Score> {
        self.players
            .iter()
            .map(|player| Score {
                id: player.id.clone(),
                number: player.number,
                sequence: player.sequence,
                score,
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
        let mut invalid = stored;
        invalid["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<TurnOrder>(invalid).is_err());
    }
}
