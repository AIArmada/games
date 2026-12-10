pub async fn ensure_google_account(
    subject: &str,
    verified_email: Option<&str>,
    display_name: Option<&str>,
) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    Ok(super::persistence::find_or_create(subject, verified_email, display_name)
        .await?
        .is_some())
}
