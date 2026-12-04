use laravel::testing::prelude::*;

#[laravel::test]
async fn guest_can_open_the_catalog(app: Application) {
    app.get("/")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Games/Index")
        .has("games");
}

#[laravel::test]
async fn guest_can_open_a_discovered_game(app: Application) {
    app.get("/play/fast-tap")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Games/Play")
        .has("game");
}

#[laravel::test]
async fn unknown_game_is_not_found(app: Application) {
    app.get("/play/unknown-game").await.assert_not_found();
}
