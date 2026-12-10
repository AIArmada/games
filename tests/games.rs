use app::features::catalog::api as catalog;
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
async fn guest_can_open_every_discovered_game(app: Application) {
    let games = catalog::games();
    assert!(!games.is_empty());
    for game in games {
        let slug = game.id.as_str();
        let url = format!("/play/{slug}");
        if game.supports_browser() {
            app.get(&url)
                .await
                .assert_ok()
                .assert_inertia()
                .component("Games/Play")
                .has("game");
        } else {
            app.get(&url).await.assert_not_found();
        }
    }
}

#[laravel::test]
async fn unknown_game_is_not_found(app: Application) {
    app.get("/play/unknown-game").await.assert_not_found();
}

#[laravel::test]
async fn unknown_web_mutation_is_not_found(app: Application) {
    app.post("/missing-page").await.assert_not_found();
}
