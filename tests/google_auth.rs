use app::models::User;
use laravel::auth::social::{self, Provider};
use laravel::testing::prelude::*;

#[laravel::test]
async fn google_creates_one_account_and_signs_in_by_subject(app: Application) -> laravel::Result<()> {
    let social = social::fake().with(
        Provider::GOOGLE,
        social::User::fake("google-first")
            .name("First Player")
            .verified_email("FIRST@example.com"),
    );
    app.get("/login")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Auth/Login");
    app.get("/auth/google/redirect").await.assert_redirect();
    social.assert_redirected(Provider::GOOGLE);
    let response = app.get("/auth/google/callback").await;
    response.assert_redirect_to("/").assert_authenticated();
    let user = User::first_where(User::google_subject.eq("google-first"))
        .await?
        .unwrap();
    assert_eq!(user.id.to_string().as_bytes()[14], b'7');
    assert_eq!(user.email, "first@example.com");
    assert!(user.password.is_none());
    assert!(user.email_verified_at.is_some());
    let home = app.get("/").with_cookies_from(&response).await;
    home.assert_ok()
        .assert_inertia()
        .equals("authenticated", true)
        .missing("account");
    assert_eq!(home.header("cache-control"), Some("private, no-store"));
    let account_page = app.get("/account").with_cookies_from(&response).await;
    account_page
        .assert_ok()
        .assert_inertia()
        .component("Account/Index")
        .equals("authenticated", true)
        .equals("account.name", "First Player")
        .equals("account.email", "first@example.com")
        .missing("account.google_subject")
        .missing("account.id");
    assert_eq!(account_page.header("cache-control"), Some("private, no-store"));
    for path in ["/", "/party", "/play/fast-tap"] {
        let signed_in = app.get(path).with_cookies_from(&response).await;
        signed_in
            .assert_ok()
            .assert_inertia()
            .equals("authenticated", true)
            .missing("account");
        assert_eq!(signed_in.header("cache-control"), Some("private, no-store"));
        app.get(path)
            .await
            .assert_ok()
            .assert_inertia()
            .equals("authenticated", false)
            .missing("account");
    }
    app.get("/account").await.assert_redirect_to("/login");
    let logout = app.post("/logout").with_cookies_from(&response).await;
    logout.assert_redirect_to("/").assert_guest();
    app.get("/")
        .with_cookies_from(&logout)
        .await
        .assert_ok()
        .assert_inertia()
        .equals("authenticated", false)
        .missing("account");
    drop(social);

    let _social = social::fake().with(
        Provider::GOOGLE,
        social::User::fake("google-first").verified_email("changed@example.com"),
    );
    app.get("/auth/google/callback").await.assert_authenticated_as(&user);
    app.assert_database_count("users", 1).await;
    assert_eq!(
        User::first_where(User::google_subject.eq("google-first"))
            .await?
            .unwrap()
            .id,
        user.id
    );
    Ok(())
}

#[laravel::test]
async fn google_rejects_unverified_identity_and_email_collision(app: Application) -> laravel::Result<()> {
    let social = social::fake().with(
        Provider::GOOGLE,
        social::User::fake("owner").verified_email("owner@example.com"),
    );
    app.get("/auth/google/callback").await.assert_authenticated();
    drop(social);

    for (subject, email, verified) in [
        ("different-subject", "OWNER@example.com", true),
        ("unverified-subject", "other@example.com", false),
    ] {
        let profile = social::User::fake(subject);
        let profile = if verified {
            profile.verified_email(email)
        } else {
            profile.unverified_email(email)
        };
        let _social = social::fake().with(Provider::GOOGLE, profile);
        app.get("/auth/google/callback")
            .await
            .assert_redirect_to("/login")
            .assert_session_has("status", "google_identity_rejected")
            .assert_guest();
        assert!(User::first_where(User::google_subject.eq(subject)).await?.is_none());
    }
    Ok(())
}

#[laravel::test]
async fn google_denial_and_forged_callback_leave_guest_play_available(app: Application) {
    let social = social::fake().denied(Provider::GOOGLE);
    app.get("/auth/google/callback")
        .await
        .assert_redirect_to("/login")
        .assert_session_has("status", "google_cancelled")
        .assert_guest();
    drop(social);

    let started = app.get("/auth/google/redirect").await;
    started.assert_redirect();
    let location = started.header("location").unwrap();
    assert!(location.starts_with("https://accounts.google.com/o/oauth2/v2/auth?"));
    assert!(location.contains("code_challenge_method=S256"));
    assert!(location.contains("prompt=select_account"));
    app.get("/auth/google/callback?state=forged&code=forged")
        .with_cookies_from(&started)
        .await
        .assert_forbidden();
    app.get("/auth/github/redirect").await.assert_not_found();
    app.get("/").await.assert_ok();
    app.get("/party").await.assert_ok();
}
