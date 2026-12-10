#[derive(Debug, thiserror::Error)]
#[error("Unable to resolve account identity")]
pub struct AccountFailure;

pub async fn ensure_google_account(
    subject: &str,
    verified_email: Option<&str>,
    display_name: Option<&str>,
) -> Result<bool, AccountFailure> {
    super::persistence::find_or_create(subject, verified_email, display_name)
        .await
        .map(|user| user.is_some())
        .map_err(|error| {
            laravel::report(error);
            AccountFailure
        })
}
