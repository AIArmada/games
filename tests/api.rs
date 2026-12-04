use laravel::testing::prelude::*;

#[laravel::test]
async fn catalog_api_is_public(app: Application) {
    app.get("/api/games").await.assert_ok();
}

#[laravel::test]
async fn api_does_not_grant_cross_origin_access(app: Application) {
    app.get("/api/games")
        .header("origin", "https://untrusted.example")
        .await
        .assert_ok()
        .assert_header_missing("access-control-allow-origin");
}
