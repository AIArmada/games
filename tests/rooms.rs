use laravel::testing::prelude::*;

#[laravel::test]
async fn party_page_is_accessible_without_an_account(app: Application) {
    app.get("/party")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Party/Index");
}

#[laravel::test]
async fn room_code_is_not_a_credential(app: Application) {
    app.get("/api/rooms/PLAY").await.assert_not_found();
    app.get("/api/rooms/PLAY").token("PLAY").await.assert_not_found();
    app.post("/api/rooms/PLAY/members").await.assert_not_found();
}
