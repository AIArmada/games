pub const LENGTH: f32 = 620.0;
pub const DURATION: f32 = 55.0;
pub const GATES: [(f32, f32); 6] = [
    (48.0, 0.0),
    (125.0, -3.0),
    (212.0, 3.0),
    (300.0, -3.0),
    (400.0, 3.0),
    (510.0, 0.0),
];
pub const HAZARDS: [(f32, f32); 6] = [
    (85.0, 3.0),
    (170.0, -3.0),
    (258.0, 0.0),
    (354.0, 3.0),
    (455.0, -3.0),
    (570.0, 0.0),
];
const STEP: f32 = 1.0 / 60.0;
const ROAD_LIMIT: f32 = 5.1;
const RIVALS: [(f32, f32, f32); 3] = [(25.0, -5.0, -3.1), (27.0, -9.0, 0.0), (29.0, -13.0, 3.1)];

pub struct Race {
    pub distance: f32,
    pub lateral: f32,
    pub speed: f32,
    pub energy: f32,
    pub elapsed: f32,
    pub gates: u32,
    pub hits: u32,
    pub boosting: bool,
    velocity: f32,
    cooldown: f32,
    accumulator: f32,
}

impl Default for Race {
    fn default() -> Self {
        Self {
            distance: 0.0,
            lateral: 0.0,
            speed: 12.0,
            energy: 60.0,
            elapsed: 0.0,
            gates: 0,
            hits: 0,
            boosting: false,
            velocity: 0.0,
            cooldown: 0.0,
            accumulator: 0.0,
        }
    }
}

pub fn rival_distance(index: usize, elapsed: f32) -> f32 {
    RIVALS
        .get(index)
        .map_or(0.0, |&(speed, start, _)| (start + speed * elapsed).min(LENGTH))
}

pub fn rival_lateral(index: usize, elapsed: f32) -> f32 {
    RIVALS
        .get(index)
        .map_or(0.0, |&(_, _, lane)| lane + (elapsed * 0.65 + index as f32).sin() * 0.65)
}

impl Race {
    pub fn finished(&self) -> bool {
        self.distance >= LENGTH || self.elapsed >= DURATION
    }

    pub fn completed(&self) -> bool {
        self.distance >= LENGTH
    }

    pub fn position(&self) -> u32 {
        1 + RIVALS
            .iter()
            .filter(|&&(speed, start, _)| start + speed * self.elapsed > self.distance)
            .count() as u32
    }

    pub fn advance(&mut self, steer: f32, brake: bool, boost: bool, dt: f32) {
        if self.finished() || !steer.is_finite() || !dt.is_finite() || dt <= 0.0 {
            return;
        }
        self.accumulator += dt.min(0.25);
        while self.accumulator >= STEP && !self.finished() {
            self.accumulator -= STEP;
            self.step(steer.clamp(-1.0, 1.0), brake, boost);
        }
    }

    fn step(&mut self, steer: f32, brake: bool, boost: bool) {
        let dt = STEP.min(DURATION - self.elapsed);
        self.cooldown = (self.cooldown - dt).max(0.0);
        self.boosting = boost && !brake && self.energy > 0.5 && self.cooldown == 0.0;
        if self.boosting {
            self.energy = (self.energy - 23.0 * dt).max(0.0);
        }
        let target = if self.cooldown > 0.0 {
            12.0
        } else if brake {
            10.0
        } else if self.boosting {
            43.0
        } else {
            31.0
        };
        let acceleration = if target < self.speed { 30.0 } else { 16.0 };
        self.speed += (target - self.speed).clamp(-acceleration * dt, acceleration * dt);
        let steering_speed = 8.2 - (self.speed / 43.0) * 2.0;
        self.velocity += (steer * steering_speed - self.velocity) * (dt * 12.0).min(1.0);
        self.lateral = (self.lateral + self.velocity * dt).clamp(-ROAD_LIMIT, ROAD_LIMIT);
        let old = self.distance;
        let travel = self.speed * dt;
        self.distance = (old + travel).min(LENGTH);
        self.elapsed = if travel > 0.0 && self.distance >= LENGTH {
            (self.elapsed + (LENGTH - old) / self.speed).min(DURATION)
        } else {
            (self.elapsed + dt).min(DURATION)
        };

        for (index, &(distance, lane)) in GATES.iter().enumerate() {
            if old < distance && self.distance >= distance && (self.lateral - lane).abs() <= 1.85 {
                self.gates |= 1 << index;
                self.energy = (self.energy + 25.0).min(100.0);
            }
        }
        for (index, &(distance, lane)) in HAZARDS.iter().enumerate() {
            if old < distance && self.distance >= distance && (self.lateral - lane).abs() <= 1.45 {
                self.hits |= 1 << index;
                self.speed = self.speed.min(12.0);
                self.cooldown = 0.8;
                self.boosting = false;
            }
        }
    }
}

pub fn split_winner(first_distance: f32, first_elapsed: f32, second_distance: f32, second_elapsed: f32) -> u32 {
    use std::cmp::Ordering;

    let order = if first_distance >= LENGTH && second_distance >= LENGTH {
        second_elapsed.total_cmp(&first_elapsed)
    } else {
        first_distance.total_cmp(&second_distance)
    };
    match order {
        Ordering::Greater => 1,
        Ordering::Less => 2,
        Ordering::Equal => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gates_charge_boost_and_hazards_slow_only_at_crossing() {
        let mut race = Race::default();
        while race.distance < 49.0 {
            race.advance(0.0, false, false, 0.05);
        }
        assert_eq!(race.gates, 1);
        assert_eq!(race.energy, 85.0);
        let normal = race.speed;
        for _ in 0..20 {
            race.advance(0.0, false, true, 0.05);
        }
        assert!(race.speed > normal);
        assert!(race.energy < 85.0);
        let mut race = Race::default();
        while race.lateral < 3.0 {
            race.advance(1.0, false, false, 0.05);
        }
        while race.distance < 86.0 {
            race.advance(0.0, false, false, 0.05);
        }
        assert_eq!(race.hits & 1, 1);
        assert!(race.speed < 20.0);
    }

    #[test]
    fn braking_steering_limits_and_invalid_time() {
        let mut race = Race::default();
        race.advance(f32::NAN, false, false, 0.1);
        race.advance(0.0, false, false, -1.0);
        assert_eq!(race.elapsed, 0.0);
        for _ in 0..100 {
            race.advance(10.0, true, true, 0.05);
        }
        assert_eq!(race.lateral, ROAD_LIMIT);
        assert!((race.speed - 10.0).abs() < 0.01);
        assert_eq!(race.energy, 60.0);
        assert!(!race.boosting);
    }

    #[test]
    fn finish_rank_and_timeout_are_terminal() {
        let mut race = Race::default();
        for _ in 0..1200 {
            race.advance(0.0, false, true, 0.05);
        }
        assert!(race.completed());
        assert!(race.finished());
        assert!((1..=4).contains(&race.position()));
        assert_eq!(race.distance, LENGTH);
        assert!(rival_distance(0, race.elapsed) <= LENGTH);
        assert!(rival_lateral(1, race.elapsed).abs() < 1.0);
        let elapsed = race.elapsed;
        race.advance(-1.0, false, true, 0.25);
        assert_eq!(race.elapsed, elapsed);
        let mut race = Race::default();
        for _ in 0..1200 {
            race.advance(0.0, true, false, 0.05);
        }
        assert!(race.finished());
        assert!(!race.completed());
        assert_eq!(race.elapsed, DURATION);
    }

    #[test]
    fn local_split_races_have_independent_controls_and_deterministic_winner() {
        let mut a = Race::default();
        let mut b = Race::default();
        for _ in 0..120 {
            a.advance(-1.0, false, true, STEP);
            b.advance(1.0, true, false, STEP);
        }
        assert!(a.lateral < -2.0 && b.lateral > 2.0);
        assert!(a.distance > b.distance);
        assert!(a.energy < b.energy);
        for _ in 0..3600 {
            a.advance(0.0, false, true, STEP);
            b.advance(0.0, false, false, STEP);
        }
        assert!(a.completed() && b.completed());
        assert_eq!(split_winner(a.distance, a.elapsed, b.distance, b.elapsed), 1);
        assert_eq!(split_winner(LENGTH, 20.0, LENGTH, 20.0), 0);
        assert_eq!(split_winner(550.0, DURATION, LENGTH, 30.0), 2);
        assert_eq!(split_winner(550.0, DURATION, 500.0, DURATION), 1);
    }

    #[test]
    fn fixed_steps_are_independent_of_render_frequency() {
        let mut a = Race::default();
        let mut b = Race::default();
        for _ in 0..60 {
            a.advance(0.4, false, true, STEP);
        }
        for _ in 0..30 {
            b.advance(0.4, false, true, STEP * 2.0);
        }
        assert!((a.distance - b.distance).abs() < 0.001);
        assert!((a.lateral - b.lateral).abs() < 0.001);
        assert!((a.energy - b.energy).abs() < 0.001);
    }
}
