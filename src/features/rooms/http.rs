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

pub fn channels() -> laravel::broadcast::Channels {
    super::realtime::channels()
}

pub async fn page() -> Page {
    inertia::render("Party/Index", props! {})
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

pub async fn start_round(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StartRound).await
}

pub async fn tap(
    Params((code, id, sequence)): Params<(String, String, u32)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    let token = request.bearer_token().ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::tap(&code, token, &id, sequence).await?)))
}

pub async fn leave(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let token = request.bearer_token().ok_or_else(|| laravel::abort(404))?;
    rooms::leave(&code, token).await?;
    Ok(Json(Value::Null))
}
