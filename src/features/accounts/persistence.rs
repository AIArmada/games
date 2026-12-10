use laravel::db;

use crate::models::User;

pub(super) async fn find_or_create(
    subject: &str,
    verified_email: Option<&str>,
    display_name: Option<&str>,
) -> laravel::Result<Option<User>> {
    let Some(email) = verified_email else {
        return Ok(None);
    };
    let email = email.trim().to_lowercase();
    if subject.is_empty() || subject.len() > 255 || email.is_empty() || email.len() > 255 {
        return Ok(None);
    }
    if let Some(user) = User::first_where(User::google_subject.eq(subject)).await? {
        return Ok(Some(user));
    }

    let name: String = display_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(&email)
        .chars()
        .take(255)
        .collect();

    let at = laravel::now();
    db::table("users")
        .insert_or_ignore([db::values! {
            id: laravel::str::uuid7(),
            name: name,
            email: email,
            email_verified_at: at.clone(),
            google_subject: subject,
            created_at: at.clone(),
            updated_at: at,
        }])
        .await?;

    User::first_where(User::google_subject.eq(subject)).await
}
