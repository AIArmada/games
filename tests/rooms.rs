use laravel::testing::prelude::*;

#[laravel::test]
async fn party_page_is_accessible_without_an_account(app: Application) {
    app.get("/party")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Party/Index");
}

#[laravel::test]
async fn room_code_is_not_a_credential(app: Application) {
    app.get("/api/rooms/PLAY").await.assert_not_found();
    app.get("/api/rooms/PLAY").token("PLAY").await.assert_not_found();
    app.post("/api/rooms/PLAY/members").await.assert_not_found();
}

#[laravel::test]
async fn private_room_lifecycle_is_authorized_and_isolated(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok().assert_json_path("room.role", "host");
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let code = host["code"].as_str().unwrap();
    let token = host["token"].as_str().unwrap();
    let room_path = format!("/api/rooms/{code}");
    let members_path = format!("{room_path}/members");
    assert_eq!(code.len(), 4);
    assert_eq!(token.len(), 48);

    let joined = app.post(&members_path).await;
    joined
        .assert_ok()
        .assert_json_path("room.role", "pending")
        .assert_json_count_at("room.players", 0);
    let guest: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let guest_token = guest["token"].as_str().unwrap();
    let id = guest["room"]["own_id"].as_str().unwrap();
    let member_path = format!("{members_path}/{id}");
    let approval_path = format!("{member_path}/approval");

    app.get(&room_path).await.assert_not_found();
    app.get(&room_path)
        .token(guest_token)
        .await
        .assert_ok()
        .assert_json_count_at("players", 0)
        .assert_json_count_at("pending", 0);
    app.get(&room_path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 1)
        .assert_json_missing_path("token")
        .assert_json_missing_path("host");

    app.post(&approval_path).token(guest_token).await.assert_not_found();
    app.delete(&room_path).token(guest_token).await.assert_not_found();

    app.post(&approval_path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_count_at("players", 1);
    app.get(&room_path)
        .token(guest_token)
        .await
        .assert_ok()
        .assert_json_path("role", "player")
        .assert_json_count_at("players", 1)
        .assert_json_count_at("pending", 0);

    let lock_path = format!("{room_path}/lock");
    app.post(&lock_path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_path("locked", true);
    app.post(&members_path).await.assert_status(409);
    app.delete(&lock_path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_path("locked", false);

    app.delete(&member_path).token(token).await.assert_ok();
    app.get(&room_path).token(guest_token).await.assert_not_found();
    app.delete(&room_path).token(token).await.assert_ok();
    app.get(&room_path).token(token).await.assert_not_found();
}

#[laravel::test]
async fn leaving_revokes_only_own_admission_and_host_departure_closes_room(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let host_token = host["token"].as_str().unwrap();
    let members = format!("{path}/members");
    let admission = format!("{path}/admission");
    let joined = app.post(&members).await;
    joined.assert_ok();
    let pending: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let pending_token = pending["token"].as_str().unwrap();

    app.delete(&admission).await.assert_not_found();
    app.delete(&admission).token(pending_token).await.assert_ok();
    app.get(&path).token(pending_token).await.assert_not_found();
    app.get(&path)
        .token(host_token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 0);

    let joined = app.post(&members).await;
    joined.assert_ok();
    let approved: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let player_token = approved["token"].as_str().unwrap();
    let id = approved["room"]["own_id"].as_str().unwrap();
    app.post(format!("{members}/{id}/approval"))
        .token(host_token)
        .await
        .assert_ok();
    app.delete(&admission).token(player_token).await.assert_ok();
    app.get(&path).token(player_token).await.assert_not_found();
    app.get(&path)
        .token(host_token)
        .await
        .assert_ok()
        .assert_json_count_at("players", 0);

    let joined = app.post(&members).await;
    joined.assert_ok();
    let other: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    app.delete(&admission).token(host_token).await.assert_ok();
    app.get(&path).token(host_token).await.assert_not_found();
    app.get(&path)
        .token(other["token"].as_str().unwrap())
        .await
        .assert_not_found();
}

#[laravel::test]
async fn room_responses_are_never_cacheable(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok().assert_header("cache-control", "private, no-store");
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = host["token"].as_str().unwrap();

    app.get(&path)
        .await
        .assert_not_found()
        .assert_header("cache-control", "private, no-store");
    app.get(&path)
        .token(token)
        .await
        .assert_ok()
        .assert_header("cache-control", "private, no-store");
    app.post(format!("{path}/members"))
        .await
        .assert_ok()
        .assert_header("cache-control", "private, no-store");
    app.delete(&path)
        .token(token)
        .await
        .assert_ok()
        .assert_header("cache-control", "private, no-store");
}

#[laravel::test]
async fn realtime_invalidations_are_private_and_revoked_admissions_stop_receiving_updates(app: Application) {
    let broadcasts = laravel::broadcast::fake();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = host["token"].as_str().unwrap();
    let host_channel = format!("private-{}", host["room"]["channel"].as_str().unwrap());
    let members = format!("{path}/members");

    let joined = app.post(&members).await;
    joined.assert_ok();
    let guest: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let guest_channel = format!("private-{}", guest["room"]["channel"].as_str().unwrap());
    let id = guest["room"]["own_id"].as_str().unwrap();
    app.post(format!("{members}/{id}/approval"))
        .token(token)
        .await
        .assert_ok();
    app.delete(format!("{members}/{id}")).token(token).await.assert_ok();
    app.post(format!("{path}/lock")).token(token).await.assert_ok();

    let records = broadcasts.broadcast_named("RoomChanged");
    assert_eq!(records.len(), 4);
    assert_eq!(records[0].channels.as_slice(), std::slice::from_ref(&host_channel));
    for record in &records[1..3] {
        assert_eq!(record.channels.len(), 2);
        assert!(record.channels.contains(&host_channel));
        assert!(record.channels.contains(&guest_channel));
    }
    assert_eq!(records[3].channels, [host_channel]);
    for record in records {
        assert_eq!(record.payload, serde_json::json!({}));
        assert!(!record.queued);
    }
}

#[laravel::test]
async fn party_dispatch_rejects_unsupported_games_and_invalid_quiz_inputs(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = host["token"].as_str().unwrap();
    let quiz = format!("{path}/rounds/brain-battle");
    let fast = format!("{path}/rounds/fast-tap");
    let members = format!("{path}/members");
    app.post(&quiz).token(token).await.assert_status(409);

    let joined = app.post(&members).await;
    joined.assert_ok();
    let guest = joined.json();
    let guest_token = guest["token"].as_str().unwrap();
    let id = guest["room"]["own_id"].as_str().unwrap();
    app.post(&quiz).token(guest_token).await.assert_not_found();
    app.post(format!("{members}/{id}/approval"))
        .token(token)
        .await
        .assert_ok();
    app.post(format!("{path}/rounds/memory-match"))
        .token(token)
        .await
        .assert_status(409);

    let started = app.post(&quiz).token(token).await;
    started.assert_ok().assert_json_path("round.game", "brain-battle");
    let body = started.json();
    let round = body["round"]["id"].as_str().unwrap();
    let input = format!("{path}/rounds/{round}/inputs");
    let first = format!("{input}/1/0");
    app.post(&fast).token(token).await.assert_status(409);
    app.post(&first).token(guest_token).await.assert_status(409);

    app.travel(4.seconds());
    app.post(&first).token(token).await.assert_status(409);
    app.post(format!("{input}/1/4"))
        .token(guest_token)
        .await
        .assert_status(409);
    app.post(format!("{input}/2/0"))
        .token(guest_token)
        .await
        .assert_status(409);
    let answered = app.post(&first).token(guest_token).await;
    answered
        .assert_ok()
        .assert_json_path("round.data.selected", 0)
        .assert_json_count_at("round.scores", 0)
        .assert_json_missing_path("round.data.correct");
    app.post(&first).token(guest_token).await.assert_status(409);
    let host_view = app.get(&path).token(token).await;
    host_view.assert_ok().assert_json_count_at("round.scores", 0);
    assert!(host_view.json()["round"]["data"]["selected"].is_null());

    app.travel(30.seconds());
    app.post(&first).token(guest_token).await.assert_status(409);
    app.get(&path)
        .token(guest_token)
        .await
        .assert_ok()
        .assert_json_count_at("round.scores", 1);
    app.post(&fast)
        .token(token)
        .await
        .assert_ok()
        .assert_json_path("round.game", "fast-tap");
    app.post(&first).token(guest_token).await.assert_status(409);
}

#[laravel::test]
async fn abandoned_join_requests_expire_and_release_capacity(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = host["token"].as_str().unwrap();
    let members = format!("{path}/members");

    let joined = app.post(&members).await;
    joined.assert_ok();
    let approved = joined.json();
    let approved_token = approved["token"].as_str().unwrap();
    let approved_id = approved["room"]["own_id"].as_str().unwrap();
    app.post(format!("{members}/{approved_id}/approval"))
        .token(token)
        .await
        .assert_ok();

    let mut pending = Vec::new();
    for _ in 0..8 {
        let joined = app.post(&members).await;
        joined.assert_ok();
        pending.push(joined.json());
    }
    app.post(&members).await.assert_status(409);
    let expired = &pending[0];
    let expired_token = expired["token"].as_str().unwrap();
    let expired_id = expired["room"]["own_id"].as_str().unwrap();

    app.travel(299.seconds());
    app.get(&path)
        .token(expired_token)
        .await
        .assert_ok()
        .assert_json_path("role", "pending");
    app.get(&path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 8);
    app.travel(1.seconds());

    app.get(&path).token(expired_token).await.assert_not_found();
    app.post(format!("{members}/{expired_id}/approval"))
        .token(token)
        .await
        .assert_status(409);
    app.get(&path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 0)
        .assert_json_count_at("players", 1);
    app.get(&path)
        .token(approved_token)
        .await
        .assert_ok()
        .assert_json_path("role", "player");

    let replacement = app.post(&members).await;
    replacement.assert_ok().assert_json_path("room.role", "pending");
    app.get(&path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 1);
    app.get(&path).token(expired_token).await.assert_not_found();
}

#[laravel::test]
async fn room_api_rejects_cross_origin_and_cross_site_browser_requests(app: Application) {
    for origin in ["https://unrelated.example", "null", "http://localhost:9000"] {
        app.post("/api/rooms")
            .header("host", "localhost")
            .header("origin", origin)
            .await
            .assert_forbidden()
            .assert_header("cache-control", "private, no-store");
    }
    for site in ["cross-site", "same-site", "none"] {
        app.post("/api/rooms")
            .header("sec-fetch-site", site)
            .await
            .assert_forbidden();
    }

    let response = app
        .post("/api/rooms")
        .header("host", "localhost")
        .header("origin", "http://localhost")
        .header("sec-fetch-site", "same-origin")
        .await;
    response.assert_ok();
    let room = response.json();
    let path = format!("/api/rooms/{}", room["code"].as_str().unwrap());
    let token = room["token"].as_str().unwrap();
    app.post(format!("{path}/members"))
        .header("origin", "https://unrelated.example")
        .await
        .assert_forbidden();
    app.delete(&path)
        .token(token)
        .header("sec-fetch-site", "same-site")
        .await
        .assert_forbidden();
    app.post("/api/room-broadcast/auth")
        .token(token)
        .header("origin", "https://unrelated.example")
        .json(json!({
            "socket_id": "1.2",
            "channel_name": format!("private-{}", room["room"]["channel"].as_str().unwrap())
        }))
        .await
        .assert_forbidden()
        .assert_header("cache-control", "private, no-store");
    app.get(&path)
        .token(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 0);
}

#[laravel::test]
async fn private_room_endpoints_bound_request_bodies(app: Application) {
    app.post("/api/rooms")
        .header("content-type", "application/json")
        .body(format!("{{\"data\":\"{}\"}}", "x".repeat(4_096)))
        .await
        .assert_status(413);
    app.post("/api/room-broadcast/auth")
        .header("content-type", "application/json")
        .body(format!("{{\"channel_name\":\"{}\"}}", "x".repeat(4_096)))
        .await
        .assert_status(413);
}

#[laravel::test]
async fn compiled_portal_disallows_untrusted_scripts_and_frames(app: Application) {
    app.get("/party")
        .await
        .assert_ok()
        .assert_header("x-frame-options", "DENY")
        .assert_header("referrer-policy", "no-referrer")
        .assert_header_contains("content-security-policy", "script-src 'self' 'wasm-unsafe-eval'")
        .assert_header_contains("content-security-policy", "frame-ancestors 'none'");
}

#[laravel::test]
async fn admission_read_and_input_limits_isolate_players_on_the_same_ip(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let host_token = host["token"].as_str().unwrap();
    let members = format!("{path}/members");

    let first = app.post(&members).await;
    first.assert_ok();
    let first = first.json();
    let first_token = first["token"].as_str().unwrap();
    let second = app.post(&members).await;
    second.assert_ok();
    let second = second.json();
    let second_token = second["token"].as_str().unwrap();
    for player in [&first, &second] {
        let id = player["room"]["own_id"].as_str().unwrap();
        app.post(format!("{members}/{id}/approval"))
            .token(host_token)
            .await
            .assert_ok();
    }

    for _ in 0..8 {
        app.get(&path).token(first_token).await.assert_ok();
    }
    app.get(&path)
        .token(first_token)
        .await
        .assert_status(429)
        .assert_header_present("retry-after");
    app.get(&path).token(second_token).await.assert_ok();
    app.get(&path).token(host_token).await.assert_ok();

    let input = format!("{path}/rounds/obsolete/inputs/1/0");
    for _ in 0..40 {
        app.post(&input).token(first_token).await.assert_status(409);
    }
    app.post(&input)
        .token(first_token)
        .await
        .assert_status(429)
        .assert_header_present("retry-after");
    app.post(&input).token(second_token).await.assert_status(409);
    app.post(&input).token("invalid-token").await.assert_not_found();

    app.travel(1.seconds());
    app.get(&path).token(first_token).await.assert_ok();
    app.post(&input).token(first_token).await.assert_status(409);
}

#[laravel::test]
async fn join_attempts_are_bounded_by_room_instance_and_refill(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let members = format!("{path}/members");

    for _ in 0..8 {
        app.post(&members).await.assert_ok();
    }
    for _ in 0..8 {
        app.post(&members).await.assert_status(409);
    }
    app.post(&members)
        .await
        .assert_status(429)
        .assert_header_present("retry-after");

    let other = app.post("/api/rooms").await;
    other.assert_ok();
    let other = other.json();
    app.post(format!("/api/rooms/{}/members", other["code"].as_str().unwrap()))
        .await
        .assert_ok();

    app.travel(5.seconds());
    app.post(&members).await.assert_status(409);
}
