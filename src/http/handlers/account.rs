use laravel::auth::Auth;
use laravel::auth::social::{self, Provider};
use laravel::db;
use laravel::inertia::{self, Inertia, Page, props};
use laravel::prelude::*;

use crate::models::User;

#[laravel::auth::page(login)]
pub async fn show() -> Page {
    inertia::render("Auth/Login", props! {})
}

pub async fn dashboard(Authenticated(user): Authenticated<User>) -> Page {
    inertia::render(
        "Account/Index",
        props! { account => serde_json::json!({ "name": user.name, "email": user.email }) },
    )
}

pub async fn google_redirect() -> laravel::Result<Redirect> {
    social::provider(Provider::GOOGLE)
        .with([("prompt", "select_account")])
        .redirect()
}

pub async fn google_callback(auth: Auth<User>) -> laravel::Result<Redirect> {
    let profile = match social::user(Provider::GOOGLE).await {
        Ok(profile) => profile,
        Err(social::Error::Denied) => return Ok(Redirect::to("/login").with("status", "google_cancelled")),
        Err(error) => return Err(error.into()),
    };

    let Some(user) = find_or_create(&profile).await? else {
        return Ok(Redirect::to("/login").with("status", "google_identity_rejected"));
    };

    auth.login(&user).await?;
    Ok(Redirect::to("/"))
}

async fn find_or_create(profile: &social::User) -> laravel::Result<Option<User>> {
    let subject = &profile.id;
    let Some(email) = profile.verified_email() else {
        return Ok(None);
    };
    let email = email.trim().to_lowercase();
    if subject.is_empty() || subject.len() > 255 || email.is_empty() || email.len() > 255 {
        return Ok(None);
    }
    if let Some(user) = User::first_where(User::google_subject.eq(subject)).await? {
        return Ok(Some(user));
    }

    let name: String = profile
        .name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(&email)
        .chars()
        .take(255)
        .collect();

    db::query!(
        "INSERT INTO users (id, name, email, email_verified_at, google_subject, created_at, updated_at)
         VALUES (uuidv7(), {name}, {email}, CURRENT_TIMESTAMP, {subject}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT DO NOTHING"
    )
    .insert()
    .await?;

    User::first_where(User::google_subject.eq(subject)).await
}

pub async fn logout(auth: Auth<User>, inertia: Inertia) -> laravel::Result<Redirect> {
    auth.logout().await?;
    inertia.clear_history();
    Ok(Redirect::to("/"))
}
