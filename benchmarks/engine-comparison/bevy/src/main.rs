#[path = "../../rules.rs"]
mod rules;

use bevy::prelude::*;
use rules::{Challenge, TARGETS};

#[derive(Resource, Default)]
struct Round(Challenge);

#[derive(Component)]
struct Avatar;

#[derive(Component)]
struct Target(usize);

fn main() {
    App::new()
        .insert_resource(ClearColor(Color::srgb(0.77, 0.89, 0.95)))
        .init_resource::<Round>()
        .add_plugins(DefaultPlugins.set(WindowPlugin {
            primary_window: Some(Window {
                canvas: Some("#arena".into()),
                fit_canvas_to_parent: true,
                prevent_default_event_handling: false,
                ..default()
            }),
            ..default()
        }))
        .add_systems(Startup, setup)
        .add_systems(Update, (advance, render, publish).chain())
        .run();
}

fn setup(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    commands.spawn((
        Mesh3d(meshes.add(Cuboid::new(10.0, 0.25, 10.0))),
        MeshMaterial3d(materials.add(Color::srgb(0.28, 0.65, 0.48))),
        Transform::from_xyz(0.0, -0.15, 0.0),
    ));

    commands.spawn((
        Avatar,
        Mesh3d(meshes.add(Cuboid::new(0.65, 0.65, 0.65))),
        MeshMaterial3d(materials.add(Color::srgb(0.20, 0.35, 0.85))),
        Transform::from_xyz(0.0, 0.33, 0.0),
    ));

    let mesh = meshes.add(Cuboid::new(0.65, 0.65, 0.65));
    let material = materials.add(Color::srgb(1.0, 0.72, 0.15));
    for (index, (x, z)) in TARGETS.into_iter().enumerate() {
        commands.spawn((
            Target(index),
            Mesh3d(mesh.clone()),
            MeshMaterial3d(material.clone()),
            Transform::from_xyz(x, 0.55, z).with_rotation(Quat::from_rotation_y(std::f32::consts::FRAC_PI_4)),
        ));
    }

    commands.spawn((
        DirectionalLight {
            illuminance: 12_000.0,
            ..default()
        },
        Transform::from_xyz(3.0, 8.0, 5.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    commands.spawn((
        Camera3d::default(),
        Transform::from_xyz(0.0, 12.0, 10.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
}

fn advance(time: Res<Time>, keys: Res<ButtonInput<KeyCode>>, mut round: ResMut<Round>) {
    if keys.just_pressed(KeyCode::KeyR) {
        round.0 = Challenge::default();
    }

    let x = (keys.pressed(KeyCode::ArrowRight) || keys.pressed(KeyCode::KeyD)) as u8 as f32
        - (keys.pressed(KeyCode::ArrowLeft) || keys.pressed(KeyCode::KeyA)) as u8 as f32;
    let z = (keys.pressed(KeyCode::ArrowDown) || keys.pressed(KeyCode::KeyS)) as u8 as f32
        - (keys.pressed(KeyCode::ArrowUp) || keys.pressed(KeyCode::KeyW)) as u8 as f32;
    round.0.advance(x, z, time.delta_secs());
}

fn render(
    round: Res<Round>,
    mut avatars: Query<&mut Transform, With<Avatar>>,
    mut targets: Query<(&Target, &mut Visibility)>,
) {
    for mut transform in &mut avatars {
        transform.translation.x = round.0.x;
        transform.translation.z = round.0.z;
    }
    for (target, mut visibility) in &mut targets {
        *visibility = if round.0.collected & (1 << target.0) != 0 {
            Visibility::Hidden
        } else {
            Visibility::Visible
        };
    }
}

fn publish(round: Res<Round>) {
    #[cfg(target_arch = "wasm32")]
    if let Some(document) = web_sys::window().and_then(|window| window.document()) {
        if let Some(status) = document.get_element_by_id("status") {
            let text = format!("{} / {}", round.0.count(), TARGETS.len());
            if status.text_content().as_deref() != Some(&text) {
                status.set_text_content(Some(&text));
            }
            let _ = status.set_attribute("data-x", &round.0.x.to_string());
            let _ = status.set_attribute("data-z", &round.0.z.to_string());
        }
    }
}
