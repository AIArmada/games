pub const TARGETS: [(f32, f32); 6] = [
    (-6.0, -6.0),
    (0.0, -7.0),
    (6.0, -6.0),
    (6.0, 6.0),
    (0.0, 7.0),
    (-6.0, 6.0),
];
pub const OBSTACLES: [(f32, f32, f32); 4] = [
    (-3.0, 0.0, 0.9),
    (3.0, 0.0, 0.9),
    (0.0, -3.0, 0.9),
    (0.0, 3.0, 0.9),
];
pub const DURATION: f32 = 60.0;
const LIMIT: f32 = 9.25;
const SPEED: f32 = 5.0;
const PLAYER_RADIUS: f32 = 0.38;
const COLLECT_RADIUS: f32 = 0.95;

#[derive(Default)]
pub struct Round {
    pub x: f32,
    pub z: f32,
    pub collected: u32,
    pub elapsed: f32,
}

impl Round {
    pub fn won(&self) -> bool {
        self.collected.count_ones() as usize == TARGETS.len()
    }

    pub fn finished(&self) -> bool {
        self.won() || self.elapsed >= DURATION
    }

    fn allowed(x: f32, z: f32) -> bool {
        x.hypot(z) <= LIMIT
            && OBSTACLES
                .iter()
                .all(|&(ox, oz, radius)| (x - ox).hypot(z - oz) >= radius + PLAYER_RADIUS)
    }

    pub fn advance(&mut self, horizontal: f32, vertical: f32, dt: f32) {
        if self.finished() || !horizontal.is_finite() || !vertical.is_finite() || !dt.is_finite() {
            return;
        }
        let dt = dt.clamp(0.0, 0.1).min(DURATION - self.elapsed);
        let horizontal = horizontal.clamp(-1.0, 1.0);
        let vertical = vertical.clamp(-1.0, 1.0);
        let length = horizontal.hypot(vertical).max(1.0);
        let dx = horizontal / length * SPEED * dt;
        let dz = vertical / length * SPEED * dt;
        if Self::allowed(self.x + dx, self.z) {
            self.x += dx;
        }
        if Self::allowed(self.x, self.z + dz) {
            self.z += dz;
        }
        self.elapsed = (self.elapsed + dt).min(DURATION);
        for (index, &(x, z)) in TARGETS.iter().enumerate() {
            if (self.x - x).hypot(self.z - z) <= COLLECT_RADIUS {
                self.collected |= 1 << index;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_collision_and_normalized_movement() {
        let mut round = Round::default();
        round.advance(1.0, 1.0, 0.1);
        assert!((round.x.hypot(round.z) - 0.5).abs() < 0.0001);
        let mut round = Round::default();
        for _ in 0..100 {
            round.advance(1.0, 0.0, 0.05);
        }
        assert!(round.x <= 3.0 - OBSTACLES[1].2 - PLAYER_RADIUS);
        let previous = (round.x, round.z, round.elapsed);
        round.advance(f32::NAN, 0.0, 0.1);
        assert_eq!((round.x, round.z, round.elapsed), previous);
        for _ in 0..200 {
            round.advance(-1.0, -1.0, 0.05);
        }
        assert!(round.x.hypot(round.z) <= LIMIT);
    }

    #[test]
    fn collect_six_and_freeze_or_expire() {
        let mut round = Round::default();
        for (x, z) in TARGETS {
            for _ in 0..150 {
                let dx = x - round.x;
                let dz = z - round.z;
                if dx.hypot(dz) < 0.3 {
                    break;
                }
                round.advance(dx / dx.hypot(dz), dz / dx.hypot(dz), 0.05);
            }
        }
        assert!(round.won());
        let previous = (round.x, round.z, round.elapsed);
        round.advance(1.0, 1.0, 0.1);
        assert_eq!((round.x, round.z, round.elapsed), previous);
        let mut round = Round::default();
        for _ in 0..601 {
            round.advance(0.0, 0.0, 0.1);
        }
        assert!(round.finished());
        assert!(!round.won());
        assert_eq!(round.elapsed, DURATION);
    }
}
