pub const DURATION_MS: u32 = 10_000;
const MIN_INTERVAL_MS: u32 = 35;

#[derive(Default)]
#[cfg_attr(not(target_arch = "wasm32"), derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(not(target_arch = "wasm32"), serde(deny_unknown_fields))]
pub struct Round {
    score: u32,
    #[cfg_attr(
        not(target_arch = "wasm32"),
        serde(deserialize_with = "serde::Deserialize::deserialize")
    )]
    last_tap: Option<u32>,
}

impl Round {
    pub fn tap(&mut self, elapsed_ms: u32) -> u32 {
        if elapsed_ms >= DURATION_MS
            || self
                .last_tap
                .is_some_and(|last| elapsed_ms < last || elapsed_ms - last < MIN_INTERVAL_MS)
        {
            return self.score;
        }

        self.last_tap = Some(elapsed_ms);
        self.score += 1;
        self.score
    }

    pub fn score(&self) -> u32 {
        self.score
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_accepts_only_ordered_and_spaced_inputs_before_deadline() {
        let mut round = Round::default();
        assert_eq!(round.tap(0), 1);
        assert_eq!(round.tap(0), 1);
        assert_eq!(round.tap(34), 1);
        assert_eq!(round.tap(35), 2);
        assert_eq!(round.tap(20), 2);
        assert_eq!(round.tap(9_999), 3);
        assert_eq!(round.tap(DURATION_MS), 3);
        assert_eq!(round.tap(u32::MAX), 3);
        assert_eq!(round.score(), 3);
    }

    #[test]
    fn a_new_round_has_no_previous_score_or_input() {
        let mut previous = Round::default();
        previous.tap(100);
        let mut next = Round::default();
        assert_eq!(next.score(), 0);
        assert_eq!(next.tap(0), 1);
    }
}
