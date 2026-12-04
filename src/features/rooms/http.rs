use laravel::http::{Next, middleware};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde_json::{Value, json};

use super::{self as rooms, HostAction};

#[middleware]
pub async fn private_response(request: Request, next: Next) -> Response {
    next.run(request)
        .await
        .with_header("cache-control", "private, no-store")
}

fn matches_browser_header(request: &Request, name: &'static str, expected: &str) -> bool {
    let headers = request.headers().get_all(name);
    let mut values = headers.iter();
    match (values.next(), values.next()) {
        (None, None) => true,
        (Some(value), None) => value.to_str().is_ok_and(|value| value == expected),
        _ => false,
    }
}

#[middleware]
pub async fn same_origin(request: Request, next: Next) -> laravel::Result<Response> {
    if !matches_browser_header(&request, "origin", &request.origin())
        || !matches_browser_header(&request, "sec-fetch-site", "same-origin")
    {
        return Err(laravel::abort(403));
    }

    Ok(next.run(request).await)
}

pub fn channels() -> laravel::broadcast::Channels {
    super::realtime::channels()
}

pub async fn page() -> Page {
    let games: Vec<_> = crate::features::catalog::games()
        .iter()
        .filter(|game| {
            game["modes"]
                .as_array()
                .is_some_and(|modes| modes.iter().any(|mode| mode == "party"))
        })
        .collect();
    inertia::render("Party/Index", props! { games })
}

pub async fn create() -> laravel::Result<Json<Value>> {
    Ok(Json(json!(rooms::create().await?)))
}

pub async fn join(Params(code): Params<String>) -> laravel::Result<Json<Value>> {
    Ok(Json(json!(rooms::join(&code).await?)))
}

pub async fn show(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let token = request.bearer_token().ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::snapshot(&code, token).await?)))
}

pub async fn approve(Params((code, id)): Params<(String, String)>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::Approve(id)).await
}

pub async fn remove(Params((code, id)): Params<(String, String)>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::Remove(id)).await
}

pub async fn lock(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::Lock(true)).await
}

pub async fn unlock(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::Lock(false)).await
}

pub async fn close(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::Close).await
}

async fn manage(code: &str, request: &Request, action: HostAction) -> laravel::Result<Json<Value>> {
    let token = request.bearer_token().ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::manage(code, token, action).await?)))
}

pub async fn start_round(
    Params((code, game)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StartRound(game)).await
}

pub async fn input(
    Params((code, id, sequence, value)): Params<(String, String, u32, u32)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    let token = request.bearer_token().ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::input(&code, token, &id, sequence, value).await?)))
}

pub async fn leave(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let token = request.bearer_token().ok_or_else(|| laravel::abort(404))?;
    rooms::leave(&code, token).await?;
    Ok(Json(Value::Null))
}
