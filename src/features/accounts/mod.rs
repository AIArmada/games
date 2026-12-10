use laravel::auth::social;
use laravel::db;

use crate::models::User;

pub(crate) async fn find_or_create(profile: &social::User) -> laravel::Result<Option<User>> {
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
