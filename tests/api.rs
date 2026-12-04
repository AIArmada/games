use laravel::testing::prelude::*;

#[laravel::test]
async fn catalog_api_is_public(app: Application) {
    app.get("/api/games").await.assert_ok();
}
