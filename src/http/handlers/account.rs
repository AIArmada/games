use laravel::auth::Auth;
use laravel::auth::social::{self, Provider};
use laravel::inertia::{self, Inertia, Page, props};
use laravel::prelude::*;

use crate::features::accounts::api as accounts;
use crate::models::User;

#[laravel::auth::page(login)]
pub async fn show() -> Page {
    inertia::render("Auth/Login", props! {})
}

pub async fn dashboard() -> Page {
    inertia::render("Account/Index", props! {})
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

    if !accounts::ensure_google_account(&profile.id, profile.verified_email(), profile.name.as_deref()).await? {
        return Ok(Redirect::to("/login").with("status", "google_identity_rejected"));
    }
    let Some(user) = User::first_where(User::google_subject.eq(&profile.id)).await? else {
        return Ok(Redirect::to("/login").with("status", "google_identity_rejected"));
    };

    auth.login(&user).await?;
    Ok(Redirect::to("/"))
}

pub async fn logout(auth: Auth<User>, inertia: Inertia) -> laravel::Result<Redirect> {
    auth.logout().await?;
    inertia.clear_history();
    Ok(Redirect::to("/"))
}
