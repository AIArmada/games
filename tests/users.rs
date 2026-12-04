use app::models::User;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn user_creation_generates_uuid_v7_and_supports_authenticated_requests(app: Application) -> laravel::Result<()> {
    let user = create!(User::factory()).await?;
    assert_eq!(user.id.to_string().as_bytes()[14], b'7');
    app.get("/").acting_as(&user).await.assert_ok();
    Ok(())
}
