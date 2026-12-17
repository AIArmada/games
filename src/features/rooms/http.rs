use axum::extract::ws::WebSocketUpgrade;
use laravel::config::cache::StoreConfig;
use laravel::http::{Next, middleware};
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde_json::{Value, json};

use crate::config::browser::BrowserRealtime;

use super::credential::{self, Budget, Credential};
use super::limits::AdmissionAction;
use super::state::AdmissionKind;
use super::{self as rooms, Admission, HostAction};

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
    let config = laravel::config();
    if config.app.env.as_str() != "testing"
        && !matches!(
            config.cache.stores.get(&config.cache.default),
            Some(StoreConfig::Redis(_))
        )
    {
        return Err(laravel::abort(503));
    }
    if config.session.domain.is_some() {
        return Err(laravel::abort(503));
    }
    if !request.is_secure() && !matches!(config.app.env.as_str(), "local" | "testing") {
        return Err(laravel::abort(403));
    }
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
        .filter(|game| game.supports_party())
        .collect();
    let durations: std::collections::BTreeMap<_, _> = games
        .iter()
        .map(|game| {
            let id = game.id.as_str();
            (id, super::rounds::PartyRound::duration(id).expect("party duration"))
        })
        .collect();
    let tournament_configurations: Vec<_> = (super::director::MIN_TOURNAMENT_PLAYERS
        ..=super::director::MAX_TOURNAMENT_PLAYERS)
        .map(|players| {
            let games: Vec<_> = super::director::tournament_games(players)
                .into_iter()
                .map(|(id, duration_ms)| json!({"id": id, "durationMs": duration_ms}))
                .collect();
            json!({
                "playerCount": players,
                "matchCount": super::director::tournament_pairs(players)
                    .expect("bounded tournament player count")
                    .len(),
                "games": games,
            })
        })
        .collect();
    let resumable_games: Vec<_> = crate::features::catalog::games()
        .iter()
        .filter(|game| game.party_timing() == Some(crate::features::catalog::Timing::TurnBased))
        .map(|game| game.id.as_str())
        .collect();
    let playlist_limits = json!({
        "maxGames": super::director::MAX_SELECTED_GAMES,
        "maxSelectionBytes": super::director::MAX_SELECTION_BYTES,
        "minRounds": super::director::MIN_ROUNDS,
        "maxRounds": super::director::MAX_ROUNDS,
        "durationsMs": durations,
        "tournament": {
            "breakMs": super::director::TOURNAMENT_BREAK_MS,
            "configurations": tournament_configurations,
        },
        "resumable": {
            "durationMs": super::resumable::RESUMABLE_DURATION_MS,
            "games": resumable_games,
        },
    });
    let config = laravel::config();
    let allow_insecure = matches!(config.app.env.as_str(), "local" | "testing");
    let realtime = config.section::<BrowserRealtime>().endpoint(allow_insecure);
    inertia::render(
        "Party/Index",
        props! { games, playlistLimits => playlist_limits, realtime },
    )
}

fn admission_response(admission: Admission, secure: bool) -> Response {
    let remaining = (admission.room.expires_at - rooms::now()).max(0);
    let cookie = credential::cookie(&admission.room.channel, &admission.token, secure).max_age(remaining.seconds());
    Response::new(Json(json!({"code": admission.code, "room": admission.room}))).with_cookie(cookie)
}

fn full_browser(budget: Budget) -> Response {
    budget.clean(Response::new(Json(json!({"message": "Admission budget exhausted"}))).with_status(422))
}

pub async fn create(request: Request) -> laravel::Result<Response> {
    AdmissionAction::Create.enforce().await?;
    let budget = Budget::inspect(&request).await?;
    if budget.full() {
        return Ok(full_browser(budget));
    }
    Ok(budget.clean(admission_response(rooms::create().await?, request.is_secure())))
}

pub async fn join(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    admit(&code, request, AdmissionKind::Player).await
}

pub async fn join_display(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    admit(&code, request, AdmissionKind::Display).await
}

async fn admit(code: &str, request: Request, kind: AdmissionKind) -> laravel::Result<Response> {
    AdmissionAction::Join.enforce().await?;
    let budget = Budget::inspect(&request).await?;
    if budget.full() {
        return Ok(full_browser(budget));
    }
    Ok(budget.clean(admission_response(rooms::join(code, kind).await?, request.is_secure())))
}

pub async fn show(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let credential = Credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::snapshot(&code, &credential).await?)))
}

pub async fn results(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    let credential = Credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(rooms::results(&code, &credential).await?)))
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
    let credential = Credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    rooms::manage(&code, &credential, HostAction::Close).await?;
    Ok(Response::new(Json(Value::Null)).without_cookie(credential.removal(request.is_secure())))
}

async fn manage(code: &str, request: &Request, action: HostAction) -> laravel::Result<Json<Value>> {
    let credential = Credential::from_request(request).ok_or_else(|| laravel::abort(404))?;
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
    let options = super::director::PlaylistOptions {
        minutes,
        break_seconds,
        games,
    };
    manage(&code, &request, HostAction::StartPlaylist(options)).await
}

pub async fn start_tournament(
    Params((code, game)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StartTournament(game)).await
}

pub async fn stop_playlist(Params(code): Params<String>, request: Request) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StopPlaylist).await
}

pub async fn start_resumable(
    Params((code, game)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StartResumable(game)).await
}

pub async fn stop_resumable(
    Params((code, id)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    manage(&code, &request, HostAction::StopResumable(id)).await
}

pub async fn ws(
    Params((code, id)): Params<(String, String)>,
    upgrade: WebSocketUpgrade,
    request: Request,
) -> laravel::Result<Response> {
    super::ws::open(Params((code, id)), upgrade, request).await
}

/// Start due realtime actors and reconcile rounds after a replacement owner is promoted. The
/// application tick calls this once per server process; tests call it directly.
pub async fn realtime_sweep() -> laravel::Result<()> {
    super::actor::sweep().await
}

pub async fn input(
    Params((code, id, sequence, value)): Params<(String, String, u32, u32)>,
    request: Request,
) -> laravel::Result<Json<Value>> {
    let credential = Credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    Ok(Json(json!(
        rooms::input(&code, &credential, &id, sequence, value).await?
    )))
}

pub async fn leave(Params(code): Params<String>, request: Request) -> laravel::Result<Response> {
    let credential = Credential::from_request(&request).ok_or_else(|| laravel::abort(404))?;
    rooms::leave(&code, &credential).await?;
    Ok(Response::new(Json(Value::Null)).without_cookie(credential.removal(request.is_secure())))
}
