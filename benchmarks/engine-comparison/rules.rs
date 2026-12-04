pub const TARGETS: [(f32, f32); 4] = [(-3.0, -3.0), (3.0, -3.0), (3.0, 3.0), (-3.0, 3.0)];
const LIMIT: f32 = 4.5;
const SPEED: f32 = 4.0;

#[derive(Default)]
pub struct Challenge {
    pub x: f32,
    pub z: f32,
    pub collected: u8,
}

impl Challenge {
    pub fn advance(&mut self, horizontal: f32, vertical: f32, dt: f32) {
        if self.finished() || !horizontal.is_finite() || !vertical.is_finite() || !dt.is_finite() {
            return;
        }
        let horizontal = horizontal.clamp(-1.0, 1.0);
        let vertical = vertical.clamp(-1.0, 1.0);
        let length = horizontal.hypot(vertical).max(1.0);
        let distance = SPEED * dt.clamp(0.0, 0.1);
        self.x = (self.x + horizontal / length * distance).clamp(-LIMIT, LIMIT);
        self.z = (self.z + vertical / length * distance).clamp(-LIMIT, LIMIT);
        for (index, &(x, z)) in TARGETS.iter().enumerate() {
            if (self.x - x).hypot(self.z - z) < 0.65 {
                self.collected |= 1 << index;
            }
        }
    }

    pub fn count(&self) -> u32 {
        self.collected.count_ones()
    }

    pub fn finished(&self) -> bool {
        self.count() as usize == TARGETS.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn movement_is_bounded_and_diagonal_speed_is_normalized() {
        let mut round = Challenge::default();
        round.advance(1.0, 1.0, 0.1);
        assert!((round.x.hypot(round.z) - 0.4).abs() < 0.0001);
        for _ in 0..100 {
            round.advance(1.0, 1.0, 1.0);
        }
        assert_eq!(round.x, LIMIT);
        assert_eq!(round.z, LIMIT);
        round.advance(f32::NAN, 0.0, 0.1);
        assert_eq!(round.x, LIMIT);
    }

    #[test]
    fn collecting_all_four_targets_finishes_and_stops_movement() {
        let mut round = Challenge::default();
        for (x, z) in TARGETS {
            for _ in 0..80 {
                let dx = x - round.x;
                let dz = z - round.z;
                let distance = dx.hypot(dz);
                if distance < 0.4 {
                    break;
                }
                round.advance(dx / distance, dz / distance, 0.05);
            }
        }
        assert_eq!(round.count(), 4);
        assert!(round.finished());
        let previous = (round.x, round.z);
        round.advance(1.0, 1.0, 0.1);
        assert_eq!((round.x, round.z), previous);
    }
}
