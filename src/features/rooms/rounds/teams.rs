use serde::{Deserialize, Serialize};

use super::{Score, turns::TurnOrder};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct TeamRoster {
    orders: [TurnOrder; 2],
}

impl TeamRoster {
    pub(super) fn new(mut players: Vec<(String, u32)>) -> Self {
        assert_eq!(players.len(), 4, "validated four-player team roster");
        players.sort_by_key(|(_, number)| *number);
        let mut groups = [Vec::new(), Vec::new()];
        for (index, player) in players.into_iter().enumerate() {
            groups[index % 2].push(player);
        }
        let [a, b] = groups;
        Self {
            orders: [TurnOrder::new(a), TurnOrder::new(b)],
        }
    }

    pub(super) fn team(&self, player: &str) -> Option<usize> {
        self.orders.iter().position(|order| order.contains(player))
    }

    pub(super) fn order(&self, team: usize) -> &TurnOrder {
        &self.orders[team]
    }

    pub(super) fn advance(&mut self, player: &str, sequence: u32) -> bool {
        let Some(team) = self.team(player) else {
            return false;
        };
        self.orders[team].advance(player, sequence)
    }

    pub(super) fn scores(&self, progress: [u32; 2]) -> Vec<Score> {
        self.orders
            .iter()
            .zip(progress)
            .flat_map(|(order, score)| order.scores(score))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn balanced_teams_have_independent_turns_and_sequences() {
        let mut teams = TeamRoster::new(vec![
            ("d".into(), 8),
            ("a".into(), 2),
            ("c".into(), 6),
            ("b".into(), 3),
        ]);
        assert_eq!(teams.team("a"), Some(0));
        assert_eq!(teams.team("b"), Some(1));
        assert_eq!(teams.team("c"), Some(0));
        assert_eq!(teams.team("d"), Some(1));
        assert!(!teams.advance("c", 1));
        assert!(teams.advance("a", 1));
        assert!(teams.advance("b", 1));
        assert!(!teams.advance("a", 2));
        assert!(!teams.advance("d", 1));
        assert!(teams.advance("c", 2));
        assert_eq!(teams.order(1).next_sequence(), 2);
        let restored: TeamRoster = serde_json::from_value(serde_json::to_value(&teams).unwrap()).unwrap();
        assert_eq!(restored.order(0).current_number(), 2);
        assert_eq!(restored.order(1).current_number(), 8);
        assert!(!teams.advance("outsider", 2));
    }
}
