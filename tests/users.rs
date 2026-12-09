use app::models::User;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn user_creation_generates_uuid_v7_and_supports_authenticated_requests(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Test User",
        email: "uuid-test@example.com",
        google_subject: "uuid-test-google-subject",
    })
    .await?;
    assert_eq!(user.id.to_string().as_bytes()[14], b'7');
    app.get("/").acting_as(&user).await.assert_ok();
    Ok(())
}

#[laravel::test]
async fn configured_database_is_postgresql_19(_app: Application) -> laravel::Result<()> {
    let version = laravel::db::query!("SELECT current_setting('server_version_num')::integer")
        .scalar::<i32>()
        .await?
        .expect("PostgreSQL server version");
    assert!(
        (190000..200000).contains(&version),
        "PostgreSQL 19 required, found {version}"
    );
    Ok(())
}
