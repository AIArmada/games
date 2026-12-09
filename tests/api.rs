use laravel::testing::prelude::*;

#[laravel::test]
async fn catalog_api_is_public(app: Application) {
    app.get("/api/games").await.assert_ok();
}

#[laravel::test]
async fn api_route_errors_use_native_json_responses(app: Application) {
    for response in [app.get("/api/missing").await, app.post("/api/missing").await] {
        response.assert_not_found();
        assert_eq!(response.json()["message"], "Not Found");
    }
    let response = app.post("/api/games").await;
    response.assert_status(405);
    assert_eq!(response.json()["message"], "Method Not Allowed");
}
