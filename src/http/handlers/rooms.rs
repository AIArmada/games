use laravel::http::{Next, middleware};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde_json::{Value, json};

use crate::config::browser::BrowserRealtime;
use crate::features::infrastructure::api as infrastructure;

use crate::features::rooms::api::{self as rooms, Admission, AdmissionKind, HostAction, PlaylistOptions};
use laravel::broadcast::Channels;
use laravel::http::sse::EventStream;
use laravel::stream::stream;

mod credential;
use credential::Budget;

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
pub async fn room_boundary(request: Request, next: Next) -> laravel::Result<Response> {
    if !infrastructure::shared_room_runtime_ready() {
        return Err(laravel::abort(503));
    }
    if !request.is_secure() && !infrastructure::permits_insecure_transport() {
        return Err(laravel::abort(403));
    }
    if !matches_browser_header(&request, "origin", &request.origin())
        || !matches_browser_header(&request, "sec-fetch-site", "same-origin")
    {
        return Err(laravel::abort(403));
    }

    Ok(next.run(request).await)
}

pub fn channels() -> Channels {
    let mut channels = Channels::default();
    channels.private("rooms.{code}.{instance}.{admission}", authorize);
    channels
}

async fn authorize(
    Params((code, instance, admission)): Params<(String, String, String)>,
    request: Request,
) -> laravel::Result<bool> {
    let Some(credential) = credential::from_request(&request) else {
        return Ok(false);
    };
    Ok(rooms::authorize_channel(&code, &instance, &admission, &credential).await?)
}

pub async fn page() -> Page {
    let games: Vec<_> = crate::features::catalog::api::games()
        .iter()
        .filter(|game| game.supports_party())
        .collect();
    let playlist_limits = rooms::playlist_limits();
    let config = laravel::config();
    let allow_insecure = infrastructure::permits_insecure_transport();
    let realtime = config.section::<BrowserRealtime>().endpoint(allow_insecure);
    inertia::render(
        "Party/Index",
        props! { games, playlistLimits => playlist_limits, realtime },
    )
}

fn admission_response(admission: Admission, secure: bool) -> Response {
    let remaining = (admission.room.expires_at - laravel::now().timestamp().as_second()).max(0);
    let cookie = credential::cookie(&admission.room.channel, &admission.token, secure).max_age(remaining.seconds());
    Response::new(Json(json!({"code": admission.code, "room": admission.room}))).with_cookie(cookie)
}

fn full_browser(budget: Budget) -> Response {
    budget.clean(Response::new(Json(json!({"message": "Admission budget exhausted"}))).with_status(422))
}

pub async fn create(request: Request) -> laravel::Result<Response> {
    let permit = rooms::charge_create().await?;
    let budget = Budget::inspect(&request).await?;
    if budget.full() {
        return Ok(full_browser(budget));
    }
    Ok(budget.clean(admission_response(rooms::create(permit).await?, request.is_secure())))
}

pub async fn join(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    admit(&code, request, AdmissionKind::Player).await
}

pub async fn join_display(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    admit(&code, request, AdmissionKind::Display).await
}

async fn admit(code: &str, request: Request, kind: AdmissionKind) -> laravel::Result<Response> {
    let permit = rooms::charge_join().await?;
    let budget = Budget::inspect(&request).await?;
    if budget.full() {
        return Ok(full_browser(budget));
    }
    Ok(budget.clean(admission_response(
        rooms::join(code, kind, permit).await?,
        request.is_secure(),
    )))
}

pub async fn show(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let credential = credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::snapshot(&code, &credential).await?)))
}

pub async fn results(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let credential = credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::results(&code, &credential).await?)))
}

pub async fn frames(
    Params((code, id)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<laravel::http::sse::EventStream> {
    let credential = credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    let mut frames = rooms::frames(&code, id, credential).await?;
    Ok(EventStream::new(stream! {
        while let Some(snapshot) = frames.next_frame().await {
            yield Json(snapshot);
        }
    })
    .without_end_event())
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

pub async fn close(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let credential = credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    rooms::manage(&code, &credential, HostAction::Close).await?;
    Ok(Response::new(Json(Value::Null)).without_cookie(credential::removal(&credential, request.is_secure())))
}

async fn manage(code: &str, request: &Request, action: HostAction) -> laravel::Result<Json<Value>> {
    let credential = credential::from_request(request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::manage(code, &credential, action).await?)))
}

pub async fn start_round(
    Params((code, game)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StartRound(game)).await
}

pub async fn start_playlist(
    Params((code, minutes, break_seconds, games)): Params<(String, u32, u32, String)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    let options = PlaylistOptions {
        minutes,
        break_seconds,
        games,
    };
    manage(&code, &request, HostAction::StartPlaylist(options)).await
}

pub async fn stop_playlist(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StopPlaylist).await
}

pub async fn input(
    Params((code, id, sequence, value)): Params<(String, String, u32, u32)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    let credential = credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(
        rooms::input(&code, &credential, &id, sequence, value).await?
    )))
}

pub async fn leave(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let credential = credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    rooms::leave(&code, &credential).await?;
    Ok(Response::new(Json(Value::Null)).without_cookie(credential::removal(&credential, request.is_secure())))
}
