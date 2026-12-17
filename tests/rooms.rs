use laravel::testing::prelude::*;
use laravel::testing::{TestRequest, TestResponse};

struct AdmissionAuth {
    channel: String,
    name: String,
    secret: String,
}

impl AdmissionAuth {
    fn from(response: &TestResponse) -> Self {
        let body = response.json();
        assert!(body.get("token").is_none());
        let channel = body["room"]["channel"].as_str().unwrap().to_owned();
        let name = format!("party-{channel}");
        let secret = response.cookie(&name).expect("admission cookie");
        assert_eq!(secret.len(), 48);
        Self { channel, name, secret }
    }
}

trait PartyRequest {
    fn party(self, auth: &AdmissionAuth) -> Self;
}

impl PartyRequest for TestRequest {
    fn party(self, auth: &AdmissionAuth) -> Self {
        self.header("x-party-admission", &auth.channel)
            .cookie(&auth.name, &auth.secret)
    }
}

#[laravel::test(app = app::testing::create_without_database)]
async fn party_page_is_accessible_without_an_account(app: Application) {
    app.get("/party")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Party/Index");
}

#[laravel::test(app = app::testing::create_without_database)]
async fn room_code_is_not_a_credential(app: Application) {
    app.get("/api/rooms/PLAY").await.assert_not_found();
    app.get("/api/rooms/PLAY").token("PLAY").await.assert_not_found();
    app.post("/api/rooms/PLAY/members").await.assert_not_found();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn private_room_lifecycle_is_authorized_and_isolated(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok().assert_json_path("room.role", "host");
    let host_auth = AdmissionAuth::from(&created);
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let code = host["code"].as_str().unwrap();
    let token = &host_auth;
    let room_path = format!("/api/rooms/{code}");
    let members_path = format!("{room_path}/members");
    assert_eq!(code.len(), 4);
    assert_eq!(token.secret.len(), 48);

    let joined = app.post(&members_path).await;
    joined
        .assert_ok()
        .assert_json_path("room.role", "pending")
        .assert_json_count_at("room.players", 0);
    let guest_auth = AdmissionAuth::from(&joined);
    let guest: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let guest_token = &guest_auth;
    let id = guest["room"]["own_id"].as_str().unwrap();
    let member_path = format!("{members_path}/{id}");
    let approval_path = format!("{member_path}/approval");

    app.get(&room_path).await.assert_not_found();
    app.get(&room_path)
        .party(guest_token)
        .await
        .assert_ok()
        .assert_json_count_at("players", 0)
        .assert_json_count_at("pending", 0);
    app.get(&room_path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 1)
        .assert_json_missing_path("token")
        .assert_json_missing_path("host");

    app.post(&approval_path).party(guest_token).await.assert_not_found();
    app.delete(&room_path).party(guest_token).await.assert_not_found();

    app.post(&approval_path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_count_at("players", 1);
    app.get(&room_path)
        .party(guest_token)
        .await
        .assert_ok()
        .assert_json_path("role", "player")
        .assert_json_count_at("players", 1)
        .assert_json_count_at("pending", 0);

    let lock_path = format!("{room_path}/lock");
    app.post(&lock_path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_path("locked", true);
    app.post(&members_path).await.assert_status(409);
    app.delete(&lock_path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_path("locked", false);

    app.delete(&member_path).party(token).await.assert_ok();
    app.get(&room_path).party(guest_token).await.assert_not_found();
    app.delete(&room_path).party(token).await.assert_ok();
    app.get(&room_path).party(token).await.assert_not_found();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn display_admission_is_read_only_and_independently_revocable(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let code = created.json()["code"].as_str().unwrap().to_owned();
    let path = format!("/api/rooms/{code}");
    let joined = app.post(format!("{path}/displays")).await;
    joined.assert_ok().assert_json_path("room.role", "pending");
    let display = AdmissionAuth::from(&joined);
    let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    let approval = format!("{path}/members/{id}/approval");
    app.post(&approval).party(&display).await.assert_not_found();
    let pending = app.get(&path).party(&host).await;
    pending.assert_ok();
    assert_eq!(pending.json()["pending"][0]["kind"], "display");
    app.post(&approval).party(&host).await.assert_ok();
    app.get(&path)
        .party(&display)
        .await
        .assert_ok()
        .assert_json_path("role", "display")
        .assert_json_count_at("players", 0)
        .assert_json_count_at("pending", 0)
        .assert_json_count_at("displays", 0);
    app.post(format!("{path}/rounds/fast-tap"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/lock"))
        .party(&display)
        .await
        .assert_not_found();
    app.delete(&path).party(&display).await.assert_not_found();
    let joined = app.post(format!("{path}/members")).await;
    joined.assert_ok();
    let player = AdmissionAuth::from(&joined);
    let player_id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{player_id}/approval"))
        .party(&host)
        .await
        .assert_ok();
    let started = app.post(format!("{path}/rounds/fast-tap")).party(&host).await;
    started.assert_ok();
    let round = started.json()["round"]["id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/rounds/{round}/inputs/1/0"))
        .party(&display)
        .await
        .assert_status(409);
    app.get(&path)
        .party(&display)
        .await
        .assert_ok()
        .assert_json_path("round.id", round.as_str())
        .assert_json_count_at("round.scores", 1);
    app.delete(format!("{path}/members/{id}"))
        .party(&host)
        .await
        .assert_ok();
    app.get(&path).party(&display).await.assert_not_found();
    app.get(&path).party(&player).await.assert_ok();
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn approved_display_is_read_only_across_management_timed_input_and_removal(app: Application) {
    app.freeze_time();
    let broadcasts = laravel::broadcast::fake();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let code = created.json()["code"].as_str().unwrap().to_owned();
    let path = format!("/api/rooms/{code}");

    let joined = app.post(format!("{path}/members")).await;
    joined.assert_ok();
    let player = AdmissionAuth::from(&joined);
    let player_id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{player_id}/approval"))
        .party(&host)
        .await
        .assert_ok();

    let joined = app.post(format!("{path}/displays")).await;
    joined.assert_ok();
    let display = AdmissionAuth::from(&joined);
    let display_id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{display_id}/approval"))
        .party(&host)
        .await
        .assert_ok();

    let joined = app.post(format!("{path}/displays")).await;
    joined.assert_ok();
    let pending_display = AdmissionAuth::from(&joined);
    let pending_id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();

    let host_channel = format!("private-{}", host.channel);
    let player_channel = format!("private-{}", player.channel);
    let display_channel = format!("private-{}", display.channel);
    let pending_channel = format!("private-{}", pending_display.channel);

    app.post(format!("{path}/members/{pending_id}/approval"))
        .party(&pending_display)
        .await
        .assert_not_found();
    let pending_view = app.get(&path).party(&host).await;
    pending_view.assert_ok();
    assert_eq!(pending_view.json()["pending"][0]["id"], pending_id.as_str());
    assert_eq!(pending_view.json()["pending"][0]["kind"], "display");

    let before = broadcasts.broadcast_named("RoomChanged").len();
    app.delete(format!("{path}/members/{pending_id}"))
        .party(&host)
        .await
        .assert_ok();
    let records = broadcasts.broadcast_named("RoomChanged");
    assert_eq!(records.len(), before + 1);
    let terminal = records.last().unwrap();
    assert_eq!(terminal.payload, serde_json::json!({}));
    assert!(!terminal.queued);
    let mut expected = vec![
        host_channel.clone(),
        player_channel.clone(),
        display_channel.clone(),
        pending_channel.clone(),
    ];
    expected.sort_unstable();
    assert_eq!(terminal.channels, expected);
    app.get(&path).party(&pending_display).await.assert_not_found();

    app.post(format!("{path}/lock")).party(&host).await.assert_ok();
    app.delete(format!("{path}/lock")).party(&host).await.assert_ok();
    let records = broadcasts.broadcast_named("RoomChanged");
    for record in &records[records.len() - 2..] {
        assert_eq!(record.payload, serde_json::json!({}));
        assert!(!record.queued);
        assert!(!record.channels.contains(&pending_channel));
    }

    let baseline_response = app.get(&path).party(&host).await;
    baseline_response.assert_ok();
    let baseline = baseline_response.json();
    let before = broadcasts.broadcast_named("RoomChanged").len();

    app.post(format!("{path}/rounds/brain-battle"))
        .party(&display)
        .await
        .assert_not_found();
    app.post(format!("{path}/playlist/1/5/brain-battle,fast-tap"))
        .party(&display)
        .await
        .assert_not_found();
    app.delete(format!("{path}/playlist"))
        .party(&display)
        .await
        .assert_not_found();
    app.post(format!("{path}/members/{player_id}/approval"))
        .party(&display)
        .await
        .assert_not_found();
    app.delete(format!("{path}/members/{player_id}"))
        .party(&display)
        .await
        .assert_not_found();
    app.post(format!("{path}/lock"))
        .party(&display)
        .await
        .assert_not_found();
    app.delete(format!("{path}/lock"))
        .party(&display)
        .await
        .assert_not_found();
    app.delete(&path).party(&display).await.assert_not_found();
    assert_eq!(broadcasts.broadcast_named("RoomChanged").len(), before);

    let after_response = app.get(&path).party(&host).await;
    after_response.assert_ok();
    let after = after_response.json();
    assert_eq!(after["revision"], baseline["revision"]);
    assert_eq!(after["players"], baseline["players"]);
    assert_eq!(after["pending"], baseline["pending"]);
    assert_eq!(after["displays"], baseline["displays"]);
    assert_eq!(after["locked"], baseline["locked"]);
    assert_eq!(after["round"], baseline["round"]);
    assert_eq!(after["playlist"], baseline["playlist"]);

    let display_view = app.get(&path).party(&display).await;
    display_view
        .assert_ok()
        .assert_json_path("role", "display")
        .assert_json_count_at("pending", 0)
        .assert_json_count_at("displays", 0);
    assert!(display_view.json()["own_id"].is_null());

    let started = app.post(format!("{path}/rounds/brain-battle")).party(&host).await;
    started.assert_ok();
    let round = started.json()["round"]["id"].as_str().unwrap().to_owned();
    app.travel(4.seconds());

    let before_response = app.get(&path).party(&host).await;
    before_response.assert_ok();
    let before_room = before_response.json();
    let before = broadcasts.broadcast_named("RoomChanged").len();
    let input = format!("{path}/rounds/{round}/inputs/1/0");
    app.post(&input).party(&display).await.assert_status(409);
    assert_eq!(broadcasts.broadcast_named("RoomChanged").len(), before);
    let after_response = app.get(&path).party(&host).await;
    after_response.assert_ok();
    let after_display_input = after_response.json();
    assert_eq!(after_display_input["revision"], before_room["revision"]);
    assert_eq!(after_display_input["round"]["scores"], before_room["round"]["scores"]);

    let accepted = app.post(&input).party(&player).await;
    accepted
        .assert_ok()
        .assert_json_path("round.data.selected", 0)
        .assert_json_missing_path("round.data.correct");
    let records = broadcasts.broadcast_named("RoomChanged");
    assert_eq!(records.len(), before + 1);
    let terminal = records.last().unwrap();
    assert_eq!(terminal.payload, serde_json::json!({}));
    assert!(!terminal.queued);
    let mut expected = vec![host_channel.clone(), player_channel.clone(), display_channel.clone()];
    expected.sort_unstable();
    assert_eq!(terminal.channels, expected);

    let display_round = app.get(&path).party(&display).await;
    display_round.assert_ok().assert_json_path("role", "display");
    assert!(display_round.json()["round"]["data"]["selected"].is_null());
    assert_eq!(display_round.json()["round"]["data"]["can_answer"], false);
    assert!(display_round.json()["round"]["data"].get("correct").is_none());

    let before = broadcasts.broadcast_named("RoomChanged").len();
    app.delete(format!("{path}/members/{display_id}"))
        .party(&host)
        .await
        .assert_ok();
    let records = broadcasts.broadcast_named("RoomChanged");
    assert_eq!(records.len(), before + 1);
    let terminal = records.last().unwrap();
    assert_eq!(terminal.payload, serde_json::json!({}));
    assert!(!terminal.queued);
    let mut expected = vec![host_channel.clone(), player_channel.clone(), display_channel.clone()];
    expected.sort_unstable();
    assert_eq!(terminal.channels, expected);
    app.get(&path).party(&display).await.assert_not_found();
    app.get(&path).party(&player).await.assert_ok();
    app.get(&path).party(&host).await.assert_ok();

    app.post(format!("{path}/lock")).party(&host).await.assert_ok();
    let records = broadcasts.broadcast_named("RoomChanged");
    let terminal = records.last().unwrap();
    assert_eq!(terminal.payload, serde_json::json!({}));
    assert!(!terminal.queued);
    let mut expected = vec![host_channel.clone(), player_channel.clone()];
    expected.sort_unstable();
    assert_eq!(terminal.channels, expected);

    app.delete(&path).party(&host).await.assert_ok();
    app.get(&path).party(&host).await.assert_not_found();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn leaving_revokes_only_own_admission_and_host_departure_closes_room(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host_auth = AdmissionAuth::from(&created);
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let host_token = &host_auth;
    let members = format!("{path}/members");
    let admission = format!("{path}/admission");
    let joined = app.post(&members).await;
    joined.assert_ok();
    let pending_auth = AdmissionAuth::from(&joined);
    let pending_token = &pending_auth;

    app.delete(&admission).await.assert_not_found();
    app.delete(&admission).party(pending_token).await.assert_ok();
    app.get(&path).party(pending_token).await.assert_not_found();
    app.get(&path)
        .party(host_token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 0);

    let joined = app.post(&members).await;
    joined.assert_ok();
    let approved_auth = AdmissionAuth::from(&joined);
    let approved: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let player_token = &approved_auth;
    let id = approved["room"]["own_id"].as_str().unwrap();
    app.post(format!("{members}/{id}/approval"))
        .party(host_token)
        .await
        .assert_ok();
    app.delete(&admission).party(player_token).await.assert_ok();
    app.get(&path).party(player_token).await.assert_not_found();
    app.get(&path)
        .party(host_token)
        .await
        .assert_ok()
        .assert_json_count_at("players", 0);

    let joined = app.post(&members).await;
    joined.assert_ok();
    let other_auth = AdmissionAuth::from(&joined);
    app.delete(&admission).party(host_token).await.assert_ok();
    app.get(&path).party(host_token).await.assert_not_found();
    app.get(&path).party(&other_auth).await.assert_not_found();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn room_responses_are_never_cacheable(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok().assert_header("cache-control", "private, no-store");
    let host_auth = AdmissionAuth::from(&created);
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = &host_auth;

    app.get(&path)
        .await
        .assert_not_found()
        .assert_header("cache-control", "private, no-store");
    app.get(&path)
        .party(token)
        .await
        .assert_ok()
        .assert_header("cache-control", "private, no-store");
    app.post(format!("{path}/members"))
        .await
        .assert_ok()
        .assert_header("cache-control", "private, no-store");
    app.delete(&path)
        .party(token)
        .await
        .assert_ok()
        .assert_header("cache-control", "private, no-store");
}

#[laravel::test(app = app::testing::create_without_database)]
async fn realtime_invalidations_are_private_and_revoked_admissions_stop_receiving_updates(app: Application) {
    let broadcasts = laravel::broadcast::fake();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host_auth = AdmissionAuth::from(&created);
    let host: serde_json::Value = serde_json::from_str(&created.text()).unwrap();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = &host_auth;
    let host_channel = format!("private-{}", host["room"]["channel"].as_str().unwrap());
    let members = format!("{path}/members");

    let joined = app.post(&members).await;
    joined.assert_ok();
    let guest: serde_json::Value = serde_json::from_str(&joined.text()).unwrap();
    let guest_channel = format!("private-{}", guest["room"]["channel"].as_str().unwrap());
    let id = guest["room"]["own_id"].as_str().unwrap();
    app.post(format!("{members}/{id}/approval"))
        .party(token)
        .await
        .assert_ok();
    app.delete(format!("{members}/{id}")).party(token).await.assert_ok();
    app.post(format!("{path}/lock")).party(token).await.assert_ok();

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

#[laravel::test(app = app::testing::create_without_database)]
async fn realtime_inputs_are_rejected_over_http_without_a_room_changed_broadcast(app: Application) {
    app.freeze_time();
    let broadcasts = laravel::broadcast::fake();
    for game in ["fast-tap", "pulse-dash"] {
        let created = app.post("/api/rooms").await;
        created.assert_ok();
        let host = AdmissionAuth::from(&created);
        let code = created.json()["code"].as_str().unwrap().to_owned();
        let path = format!("/api/rooms/{code}");
        let mut players = Vec::new();
        for _ in 0..2 {
            let joined = app.post(format!("{path}/members")).await;
            joined.assert_ok();
            let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
            app.post(format!("{path}/members/{id}/approval"))
                .party(&host)
                .await
                .assert_ok();
            players.push(AdmissionAuth::from(&joined));
        }
        let started = app.post(format!("{path}/rounds/{game}")).party(&host).await;
        started.assert_ok();
        let round = started.json()["round"]["id"].as_str().unwrap().to_owned();
        app.travel(4.seconds());

        let before = broadcasts.broadcast_named("RoomChanged").len();
        app.post(format!("{path}/rounds/{round}/inputs/1/0"))
            .party(&players[0])
            .await
            .assert_status(409);
        let view = app.get(&path).party(&host).await;
        view.assert_ok();
        assert!(
            view.json()["round"]["scores"]
                .as_array()
                .unwrap()
                .iter()
                .all(|score| score["sequence"].as_u64() == Some(0))
        );
        assert_eq!(broadcasts.broadcast_named("RoomChanged").len(), before);
        app.delete(&path).party(&host).await.assert_ok();
    }
}

#[laravel::test(app = app::testing::create_without_database)]
async fn concurrent_timed_round_inputs_commit_distinct_revisions_and_converge(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    let mut players = Vec::new();
    for _ in 0..4 {
        let joined = app.post(format!("{path}/members")).await;
        joined.assert_ok();
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        app.post(format!("{path}/members/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
        players.push(AdmissionAuth::from(&joined));
    }
    let started = app.post(format!("{path}/rounds/brain-battle")).party(&host).await;
    started.assert_ok();
    let round = started.json()["round"]["id"].as_str().unwrap().to_owned();
    app.travel(4.seconds());
    let input = format!("{path}/rounds/{round}/inputs/1/0");
    let (a, b, c, d) = tokio::join!(
        async { app.post(&input).party(&players[0]).await },
        async { app.post(&input).party(&players[1]).await },
        async { app.post(&input).party(&players[2]).await },
        async { app.post(&input).party(&players[3]).await },
    );
    let mut revisions = Vec::new();
    for response in [a, b, c, d] {
        response
            .assert_ok()
            .assert_json_path("round.data.selected", 0)
            .assert_json_count_at("round.scores", 0)
            .assert_json_missing_path("round.data.correct");
        revisions.push(response.json()["revision"].as_u64().unwrap());
    }
    revisions.sort_unstable();
    revisions.dedup();
    assert_eq!(revisions.len(), 4);
    let final_room = app.get(&path).party(&host).await;
    final_room.assert_ok().assert_json_count_at("round.scores", 0);
    let final_body = final_room.json();
    assert_eq!(final_body["revision"].as_u64(), revisions.last().copied());
    for player in &players {
        app.get(&path)
            .party(player)
            .await
            .assert_ok()
            .assert_json_path("round.data.selected", 0);
    }
    app.travel(30.seconds());
    app.get(&path)
        .party(&host)
        .await
        .assert_ok()
        .assert_json_count_at("round.scores", 4);
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn turn_based_inputs_return_a_snapshot_and_broadcast_room_changed(app: Application) {
    app.freeze_time();
    let broadcasts = laravel::broadcast::fake();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let code = created.json()["code"].as_str().unwrap().to_owned();
    let path = format!("/api/rooms/{code}");
    let mut players = Vec::new();
    for _ in 0..2 {
        let joined = app.post(format!("{path}/members")).await;
        joined.assert_ok();
        let player = AdmissionAuth::from(&joined);
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        app.post(format!("{path}/members/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
        players.push(player);
    }
    let started = app.post(format!("{path}/rounds/circuit-relay")).party(&host).await;
    started.assert_ok();
    let round = started.json()["round"]["id"].as_str().unwrap().to_owned();
    app.travel(4.seconds());
    let active = app.get(&path).party(&players[0]).await;
    active.assert_ok();
    let target = active.json()["round"]["data"]["target"].as_u64().unwrap();

    let before = broadcasts.broadcast_named("RoomChanged").len();
    let accepted = app
        .post(format!("{path}/rounds/{round}/inputs/1/{target}"))
        .party(&players[0])
        .await;
    accepted
        .assert_ok()
        .assert_json_path("round.data.progress", 1)
        .assert_json_path("round.data.turn", 2);
    assert_eq!(broadcasts.broadcast_named("RoomChanged").len(), before + 1);
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn party_dispatch_rejects_unsupported_games_and_invalid_quiz_inputs(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host_auth = AdmissionAuth::from(&created);
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = &host_auth;
    let quiz = format!("{path}/rounds/brain-battle");
    let fast = format!("{path}/rounds/fast-tap");
    let members = format!("{path}/members");
    app.post(&quiz).party(token).await.assert_status(409);

    let joined = app.post(&members).await;
    joined.assert_ok();
    let guest_auth = AdmissionAuth::from(&joined);
    let guest = joined.json();
    let guest_token = &guest_auth;
    let id = guest["room"]["own_id"].as_str().unwrap();
    app.post(&quiz).party(guest_token).await.assert_not_found();
    app.post(format!("{members}/{id}/approval"))
        .party(token)
        .await
        .assert_ok();
    app.post(format!("{path}/rounds/memory-match"))
        .party(token)
        .await
        .assert_status(409);

    let started = app.post(&quiz).party(token).await;
    started.assert_ok().assert_json_path("round.game", "brain-battle");
    let body = started.json();
    let round = body["round"]["id"].as_str().unwrap();
    let input = format!("{path}/rounds/{round}/inputs");
    let first = format!("{input}/1/0");
    app.post(&fast).party(token).await.assert_status(409);
    app.post(&first).party(guest_token).await.assert_status(409);

    app.travel(4.seconds());
    app.post(&first).party(token).await.assert_status(409);
    app.post(format!("{input}/1/4"))
        .party(guest_token)
        .await
        .assert_status(409);
    app.post(format!("{input}/2/0"))
        .party(guest_token)
        .await
        .assert_status(409);
    let answered = app.post(&first).party(guest_token).await;
    answered
        .assert_ok()
        .assert_json_path("round.data.selected", 0)
        .assert_json_count_at("round.scores", 0)
        .assert_json_missing_path("round.data.correct");
    app.post(&first).party(guest_token).await.assert_status(409);
    let host_view = app.get(&path).party(token).await;
    host_view.assert_ok().assert_json_count_at("round.scores", 0);
    assert!(host_view.json()["round"]["data"]["selected"].is_null());

    app.travel(30.seconds());
    app.post(&first).party(guest_token).await.assert_status(409);
    app.get(&path)
        .party(guest_token)
        .await
        .assert_ok()
        .assert_json_count_at("round.scores", 1);
    app.post(&fast)
        .party(token)
        .await
        .assert_ok()
        .assert_json_path("round.game", "fast-tap");
    app.post(&first).party(guest_token).await.assert_status(409);
}

#[laravel::test(app = app::testing::create_without_database)]
async fn abandoned_join_requests_expire_and_release_capacity(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host_auth = AdmissionAuth::from(&created);
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let token = &host_auth;
    let members = format!("{path}/members");

    let joined = app.post(&members).await;
    joined.assert_ok();
    let approved_auth = AdmissionAuth::from(&joined);
    let approved = joined.json();
    let approved_token = &approved_auth;
    let approved_id = approved["room"]["own_id"].as_str().unwrap();
    app.post(format!("{members}/{approved_id}/approval"))
        .party(token)
        .await
        .assert_ok();

    let mut pending = Vec::new();
    for _ in 0..8 {
        let joined = app.post(&members).await;
        joined.assert_ok();
        pending.push((joined.json(), AdmissionAuth::from(&joined)));
    }
    app.post(&members).await.assert_status(409);
    let expired = &pending[0];
    let expired_token = &expired.1;
    let expired_id = expired.0["room"]["own_id"].as_str().unwrap();

    app.travel(299.seconds());
    app.get(&path)
        .party(expired_token)
        .await
        .assert_ok()
        .assert_json_path("role", "pending");
    app.get(&path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 8);
    app.travel(1.seconds());

    app.get(&path).party(expired_token).await.assert_not_found();
    app.post(format!("{members}/{expired_id}/approval"))
        .party(token)
        .await
        .assert_status(409);
    app.get(&path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 0)
        .assert_json_count_at("players", 1);
    app.get(&path)
        .party(approved_token)
        .await
        .assert_ok()
        .assert_json_path("role", "player");

    let replacement = app.post(&members).await;
    replacement.assert_ok().assert_json_path("room.role", "pending");
    app.get(&path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 1);
    app.get(&path).party(expired_token).await.assert_not_found();
}

#[laravel::test(app = app::testing::create_without_database)]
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
    let room_auth = AdmissionAuth::from(&response);
    let room = response.json();
    let path = format!("/api/rooms/{}", room["code"].as_str().unwrap());
    let token = &room_auth;
    app.post(format!("{path}/members"))
        .header("origin", "https://unrelated.example")
        .await
        .assert_forbidden();
    app.delete(&path)
        .party(token)
        .header("sec-fetch-site", "same-site")
        .await
        .assert_forbidden();
    app.post("/api/room-broadcast/auth")
        .party(token)
        .header("origin", "https://unrelated.example")
        .json(json!({
            "socket_id": "1.2",
            "channel_name": format!("private-{}", room["room"]["channel"].as_str().unwrap())
        }))
        .await
        .assert_forbidden()
        .assert_header("cache-control", "private, no-store");
    app.get(&path)
        .party(token)
        .await
        .assert_ok()
        .assert_json_count_at("pending", 0);
}

#[laravel::test(app = app::testing::create_without_database)]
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
    app.post("/api/rooms")
        .header("content-type", "multipart/form-data; boundary=parts")
        .body(format!(
            "--parts\r\nContent-Disposition: form-data; name=\"data\"\r\n\r\n{}\r\n--parts--\r\n",
            "x".repeat(4_096)
        ))
        .await
        .assert_status(413);
}

#[laravel::test(app = app::testing::create_without_database)]
async fn compiled_portal_disallows_untrusted_scripts_and_frames(app: Application) {
    app.get("/party")
        .await
        .assert_ok()
        .assert_header("x-frame-options", "DENY")
        .assert_header("referrer-policy", "no-referrer")
        .assert_header_contains("content-security-policy", "script-src 'self' 'wasm-unsafe-eval'")
        .assert_header_contains("content-security-policy", "frame-ancestors 'none'");
}

#[laravel::test(app = app::testing::create_without_database)]
async fn admission_read_and_input_limits_isolate_players_on_the_same_ip(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host_auth = AdmissionAuth::from(&created);
    let host = created.json();
    let path = format!("/api/rooms/{}", host["code"].as_str().unwrap());
    let host_token = &host_auth;
    let members = format!("{path}/members");

    let first = app.post(&members).await;
    first.assert_ok();
    let first_auth = AdmissionAuth::from(&first);
    let first = first.json();
    let first_token = &first_auth;
    let second = app.post(&members).await;
    second.assert_ok();
    let second_auth = AdmissionAuth::from(&second);
    let second = second.json();
    let second_token = &second_auth;
    for player in [&first, &second] {
        let id = player["room"]["own_id"].as_str().unwrap();
        app.post(format!("{members}/{id}/approval"))
            .party(host_token)
            .await
            .assert_ok();
    }

    for _ in 0..8 {
        app.get(&path).party(first_token).await.assert_ok();
    }
    app.get(&path)
        .party(first_token)
        .await
        .assert_status(429)
        .assert_header_present("retry-after");
    app.get(&path).party(second_token).await.assert_ok();
    app.get(&path).party(host_token).await.assert_ok();

    let input = format!("{path}/rounds/obsolete/inputs/1/0");
    for _ in 0..40 {
        app.post(&input).party(first_token).await.assert_status(409);
    }
    app.post(&input)
        .party(first_token)
        .await
        .assert_status(429)
        .assert_header_present("retry-after");
    app.post(&input).party(second_token).await.assert_status(409);
    app.post(&input).token("invalid-token").await.assert_not_found();

    app.travel(1.seconds());
    app.get(&path).party(first_token).await.assert_ok();
    app.post(&input).party(first_token).await.assert_status(409);
}

#[laravel::test(app = app::testing::create_without_database)]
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

#[laravel::test(app = app::testing::create_without_database)]
async fn cookie_authority_requires_exact_selector_and_cannot_fall_back_to_bearer(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok().assert_json_missing_path("token");
    let host = AdmissionAuth::from(&created);
    let cookie = created.header("set-cookie").unwrap();
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Strict"));
    assert!(cookie.contains("Path=/"));
    assert!(!cookie.contains("Domain="));
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());

    let joined = app.post(format!("{path}/members")).await;
    joined.assert_ok().assert_json_missing_path("token");
    let guest = AdmissionAuth::from(&joined);

    app.get(&path).token(&host.secret).await.assert_not_found();
    app.get(&path).cookie(&host.name, &host.secret).await.assert_not_found();
    app.get(&path)
        .header("x-party-admission", &guest.channel)
        .cookie(&guest.name, &host.secret)
        .await
        .assert_not_found();
    app.get(&path)
        .party(&guest)
        .cookie(&host.name, &host.secret)
        .await
        .assert_ok()
        .assert_json_path("role", "pending");
    app.get(&path)
        .party(&host)
        .cookie(&guest.name, &guest.secret)
        .await
        .assert_ok()
        .assert_json_path("role", "host");

    app.delete(format!("{path}/admission"))
        .party(&guest)
        .await
        .assert_ok()
        .assert_cookie_expired(&guest.name);
    app.get(&path).party(&guest).await.assert_not_found();
    app.get(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn duplicate_selected_admission_cookie_is_rejected_without_mutating_room(app: Application) {
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    let valid = format!("{}={}", host.name, host.secret);
    let invalid = format!("{}=invalid", host.name);
    for cookie in [
        format!("{valid}; {invalid}"),
        format!("{invalid}; {valid}"),
        format!("{valid}; {valid}"),
    ] {
        app.get(&path)
            .header("x-party-admission", &host.channel)
            .header("cookie", &cookie)
            .await
            .assert_not_found();
        app.delete(&path)
            .header("x-party-admission", &host.channel)
            .header("cookie", &cookie)
            .await
            .assert_not_found();
    }
    app.get(&path)
        .header("x-party-admission", &host.channel)
        .header("cookie", format!("theme=light; {valid}"))
        .await
        .assert_ok();
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn https_admission_cookies_use_secure_host_prefix(app: Application) {
    let created = app.post("https://localhost/api/rooms").await;
    created.assert_ok();
    let body = created.json();
    let channel = body["room"]["channel"].as_str().unwrap();
    let name = format!("__Host-party-{channel}");
    let cookie = created.header("set-cookie").unwrap();
    assert!(cookie.starts_with(&format!("{name}=")));
    assert!(cookie.contains("Secure"));
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Strict"));
    assert!(cookie.contains("Path=/"));
    assert!(!cookie.contains("Domain="));
    let secret = created.cookie(&name).unwrap();
    let path = format!("https://localhost/api/rooms/{}", body["code"].as_str().unwrap());
    app.get(&path)
        .header("x-party-admission", channel)
        .cookie(&name, &secret)
        .await
        .assert_ok();
    app.delete(&path)
        .header("x-party-admission", channel)
        .cookie(&name, &secret)
        .await
        .assert_ok()
        .assert_cookie_expired(&name);
}

fn broad_cookie_domain() -> Application {
    app::testing::configure_without_database()
        .with_env("SESSION_DOMAIN", "example.com")
        .create()
}

#[laravel::test(app = broad_cookie_domain)]
async fn room_admissions_fail_closed_on_a_shared_cookie_domain(app: Application) {
    app.post("/api/rooms").await.assert_status(503);
}

fn local_memory_limiter() -> Application {
    app::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_envs([
            ("APP_ENV", "local"),
            ("APP_DEBUG", "true"),
            ("CACHE_STORE", "memory"),
            ("SESSION_DRIVER", "memory"),
            ("BROADCAST_CONNECTION", "discard"),
            ("OTEL_SDK_DISABLED", "true"),
        ])
        .create()
}

#[laravel::test(app = local_memory_limiter)]
async fn room_runtime_requires_shared_redis_limits_without_affecting_catalog(app: Application) {
    app.post("/api/rooms").await.assert_status(503);
    app.get("/api/games").await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn browser_admission_budget_preserves_live_rooms_and_prunes_revoked_cookies(app: Application) {
    app.freeze_time();
    let mut hosts = Vec::new();
    for _ in 0..8 {
        let mut request = app.post("/api/rooms");
        for (auth, _) in &hosts {
            let auth: &AdmissionAuth = auth;
            request = request.cookie(&auth.name, &auth.secret);
        }
        let created = request.await;
        created.assert_ok();
        let auth = AdmissionAuth::from(&created);
        let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
        hosts.push((auth, path));
    }
    let mut full = app.post("/api/rooms");
    for (auth, _) in &hosts {
        full = full.cookie(&auth.name, &auth.secret);
    }
    full.await.assert_status(422);
    let (retired, path) = &hosts[0];
    app.delete(path).party(retired).await.assert_ok();
    let mut next = app.post("/api/rooms");
    for (auth, _) in &hosts {
        next = next.cookie(&auth.name, &auth.secret);
    }
    let created = next.await;
    created.assert_ok().assert_cookie_expired(&retired.name);
    for (auth, path) in hosts.iter().skip(1) {
        app.get(path).party(auth).await.assert_ok();
        created.assert_cookie_missing(&auth.name);
    }
    let auth = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    app.get(&path).party(&auth).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn pending_deadline_releases_browser_admission_budget_without_touching_other_cookies(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    let host = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    let joined = app.post(format!("{path}/members")).await;
    let guest = AdmissionAuth::from(&joined);
    app.travel(300.seconds());
    let next = app
        .post(format!("{path}/members"))
        .cookie(&host.name, &host.secret)
        .cookie(&guest.name, &guest.secret)
        .cookie("theme", "light")
        .await;
    next.assert_ok()
        .assert_cookie_expired(&guest.name)
        .assert_cookie_missing(&host.name)
        .assert_cookie_missing("theme");
    app.get(&path).party(&host).await.assert_ok();
    app.get(&path).party(&guest).await.assert_not_found();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn admission_scan_rejects_excess_cookie_names_before_allocating_room_state(app: Application) {
    let mut request = app.post("/api/rooms");
    for i in 0..33 {
        request = request.cookie(
            &format!("party-rooms.PLAY.0193fced-4f35-7000-8000-{i:012x}.host"),
            "invalid",
        );
    }
    request.await.assert_status(431);
}

#[laravel::test(app = app::testing::create_without_database)]
async fn playlist_advances_on_authoritative_deadlines_and_preserves_frozen_roster(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    let host = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    let joined = app.post(format!("{path}/members")).await;
    let guest = AdmissionAuth::from(&joined);
    let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{id}/approval"))
        .party(&host)
        .await
        .assert_ok();
    let pending = app.post(format!("{path}/members")).await;
    let other = AdmissionAuth::from(&pending);
    let other_id = pending.json()["room"]["own_id"].as_str().unwrap().to_owned();
    let playlist = format!("{path}/playlist");
    let start = format!("{playlist}/1/5/brain-battle,fast-tap");
    app.post(&start).party(&guest).await.assert_not_found();
    for invalid in ["4/5/fast-tap", "1/0/fast-tap", "1/5/sudoku", "1/5/fast-tap,fast-tap"] {
        app.post(format!("{playlist}/{invalid}"))
            .party(&host)
            .await
            .assert_status(409);
    }
    let response = app.post(&start).party(&host).await;
    response
        .assert_ok()
        .assert_json_path("playlist.current", 1)
        .assert_json_path("playlist.completed", 0);
    let body = response.json();
    assert_eq!(
        body["playlist"]["games"],
        serde_json::json!(["brain-battle", "fast-tap"])
    );
    assert_eq!(body["playlist"]["format"], "series");
    assert!(body["playlist"]["matches"].is_null());
    let first = body["round"]["id"].as_str().unwrap().to_owned();
    let first_end = body["round"]["ends_at"].as_i64().unwrap();
    let now = body["server_now_ms"].as_i64().unwrap();
    app.get(&path)
        .party(&guest)
        .await
        .assert_ok()
        .assert_json_path("round.id", first.as_str());
    let pending_view = app.get(&path).party(&other).await;
    pending_view.assert_ok();
    assert!(pending_view.json()["playlist"].is_null());
    assert!(pending_view.json()["round"].is_null());
    app.get(format!("{path}/results")).await.assert_not_found();
    app.get(format!("{path}/results"))
        .party(&other)
        .await
        .assert_not_found();
    let before = app.get(format!("{path}/results")).party(&host).await;
    before.assert_ok();
    assert_eq!(before.json(), serde_json::json!([]));
    app.post(format!("{path}/members/{other_id}/approval"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/members")).await.assert_status(409);
    app.post(format!("{path}/rounds/fast-tap"))
        .party(&host)
        .await
        .assert_status(409);
    app.delete(&playlist).party(&guest).await.assert_not_found();

    app.travel((first_end - now).milliseconds());
    let result = app.get(format!("{path}/results")).party(&host).await;
    result.assert_ok();
    assert_eq!(result.json().as_array().unwrap().len(), 1);
    assert_eq!(result.header("cache-control"), Some("private, no-store"));
    let player_result = app.get(format!("{path}/results")).party(&guest).await;
    player_result.assert_ok();
    assert_eq!(player_result.json(), result.json());
    let between = app.get(&path).party(&host).await;
    between
        .assert_ok()
        .assert_json_path("playlist.completed", 1)
        .assert_json_path("round.id", first.as_str());
    assert_eq!(between.json()["round"]["next_refresh_at"], first_end + 5_000);
    app.travel(5.seconds());
    let next = app.get(&path).party(&guest).await;
    next.assert_ok().assert_json_path("playlist.current", 2);
    let second = next.json()["round"]["id"].as_str().unwrap().to_owned();
    assert_ne!(first, second);
    app.post(format!("{path}/rounds/{first}/inputs/1/0"))
        .party(&guest)
        .await
        .assert_status(409);
    let stopped = app.delete(&playlist).party(&host).await;
    stopped
        .assert_ok()
        .assert_json_path("playlist.cancelled", true)
        .assert_json_path("playlist.completed", 1);
    assert!(stopped.json()["round"].is_null());
    app.get(&path)
        .party(&guest)
        .await
        .assert_ok()
        .assert_json_path("playlist.finished", true);
    app.post(format!("{path}/members/{other_id}/approval"))
        .party(&host)
        .await
        .assert_ok();
    app.post(format!("{path}/rounds/{second}/inputs/1/0"))
        .party(&guest)
        .await
        .assert_status(409);
    let longer = app.post(format!("{playlist}/5/10/brain-battle")).party(&host).await;
    longer.assert_ok();
    let longer = longer.json();
    assert!(longer["playlist"]["games"].as_array().unwrap().len() > 2);
    assert!(
        longer["playlist"]["games"]
            .as_array()
            .unwrap()
            .iter()
            .all(|game| game == "brain-battle")
    );
    assert!(longer["playlist"]["ends_at"].as_i64().unwrap() <= longer["server_now_ms"].as_i64().unwrap() + 300_000);
    app.delete(&playlist).party(&host).await.assert_ok();
    app.post(format!("{path}/rounds/fast-tap"))
        .party(&host)
        .await
        .assert_ok();
}

fn small_admission_budgets() -> Application {
    app::testing::configure_without_database()
        .with_envs([("ROOM_CREATE_PER_MINUTE", "2"), ("ROOM_JOIN_PER_MINUTE", "2")])
        .create()
}

#[laravel::test(app = small_admission_budgets)]
async fn global_admission_budgets_are_separate_and_do_not_block_existing_rooms(app: Application) {
    app.freeze_time();
    let first = app.post("/api/rooms").await;
    first.assert_ok();
    let host = AdmissionAuth::from(&first);
    let path = format!("/api/rooms/{}", first.json()["code"].as_str().unwrap());
    let second = app.post("/api/rooms").await;
    second.assert_ok();
    let third = app.post("/api/rooms").await;
    third
        .assert_status(429)
        .assert_header("cache-control", "private, no-store");
    let joined = app.post(format!("{path}/members")).await;
    joined.assert_ok();
    let guest = AdmissionAuth::from(&joined);
    let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post("/api/rooms/invalid/members").await.assert_not_found();
    app.post(format!("{path}/members")).await.assert_status(429);
    app.post(format!("{path}/members/{id}/approval"))
        .party(&host)
        .await
        .assert_ok();
    app.get(&path)
        .party(&guest)
        .await
        .assert_ok()
        .assert_json_path("role", "player");
    app.delete(&path).party(&host).await.assert_ok();
    app.travel(30.seconds());
    app.post("/api/rooms").await.assert_ok();
    app.post("/api/rooms/invalid/members").await.assert_not_found();
}

fn small_room_capacity() -> Application {
    app::testing::configure_without_database()
        .with_env("ROOM_MAX_ACTIVE", "2")
        .create()
}

#[laravel::test(app = small_room_capacity)]
async fn active_room_capacity_blocks_new_rooms_without_blocking_existing_rooms(app: Application) {
    let first = app.post("/api/rooms").await;
    first.assert_ok();
    let host = AdmissionAuth::from(&first);
    let path = format!("/api/rooms/{}", first.json()["code"].as_str().unwrap());
    let second = app.post("/api/rooms").await;
    second.assert_ok();
    let other = AdmissionAuth::from(&second);
    let other_path = format!("/api/rooms/{}", second.json()["code"].as_str().unwrap());
    app.post("/api/rooms")
        .await
        .assert_status(503)
        .assert_header("cache-control", "private, no-store");
    let joined = app.post(format!("{path}/members")).await;
    joined.assert_ok();
    let guest = AdmissionAuth::from(&joined);
    let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{id}/approval"))
        .party(&host)
        .await
        .assert_ok();
    app.get(&path)
        .party(&guest)
        .await
        .assert_ok()
        .assert_json_path("role", "player");
    app.delete(&other_path).party(&other).await.assert_ok();
    let third = app.post("/api/rooms").await;
    third.assert_ok();
    app.get(&path).party(&host).await.assert_ok();
    app.delete(&path).party(&host).await.assert_ok();
    app.delete(format!("/api/rooms/{}", third.json()["code"].as_str().unwrap()))
        .party(&AdmissionAuth::from(&third))
        .await
        .assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn cooperative_room_inputs_require_the_current_admitted_player(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let code = created.json()["code"].as_str().unwrap().to_owned();
    let path = format!("/api/rooms/{code}");
    let mut players = Vec::new();
    for _ in 0..2 {
        let joined = app.post(format!("{path}/members")).await;
        joined.assert_ok();
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        players.push(AdmissionAuth::from(&joined));
        app.post(format!("{path}/members/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
    }
    let started = app.post(format!("{path}/rounds/circuit-relay")).party(&host).await;
    started.assert_ok();
    let id = started.json()["round"]["id"].as_str().unwrap().to_owned();
    app.travel(4.seconds());
    let before = app.get(&path).party(&host).await;
    before.assert_ok();
    let target = before.json()["round"]["data"]["target"].as_u64().unwrap();
    let input = format!("{path}/rounds/{id}/inputs/1/{target}");
    app.post(&input).party(&host).await.assert_status(409);
    app.post(&input).party(&players[1]).await.assert_status(409);
    app.post(&input)
        .party(&players[0])
        .await
        .assert_ok()
        .assert_json_path("round.data.progress", 1)
        .assert_json_path("round.data.turn", 2);
    app.post(&input).party(&players[0]).await.assert_status(409);
    let other = app.get(&path).party(&players[1]).await;
    other.assert_ok().assert_json_path("round.data.can_act", true);
    let target = other.json()["round"]["data"]["target"].as_u64().unwrap();
    let next = format!("{path}/rounds/{id}/inputs/2/{target}");
    app.post(&next)
        .party(&players[1])
        .await
        .assert_ok()
        .assert_json_path("round.data.progress", 2)
        .assert_json_path("round.data.turn", 1);
    app.travel(30.seconds());
    app.post(&next).party(&players[1]).await.assert_status(409);
    app.get(&path)
        .party(&host)
        .await
        .assert_ok()
        .assert_json_path("round.data.progress", 2);
    app.post(format!("{path}/playlist/3/5/circuit-relay,fast-tap"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/playlist/3/5/circuit-relay"))
        .party(&host)
        .await
        .assert_ok()
        .assert_json_path("playlist.relationship", "cooperative")
        .assert_json_path("playlist.goals_completed", 0);
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn team_playlist_keeps_frozen_membership_and_counts_only_completed_rounds(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    let mut players = Vec::new();
    let mut ids = Vec::new();
    for _ in 0..4 {
        let joined = app.post(format!("{path}/members")).await;
        joined.assert_ok();
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        players.push(AdmissionAuth::from(&joined));
        app.post(format!("{path}/members/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
        ids.push(id);
    }
    let started = app
        .post(format!("{path}/playlist/3/5/signal-sprint"))
        .party(&host)
        .await;
    started
        .assert_ok()
        .assert_json_path("playlist.relationship", "team")
        .assert_json_path("playlist.teams.0.wins", 0)
        .assert_json_path("playlist.draws", 0);
    let round = started.json()["round"]["id"].as_str().unwrap().to_owned();
    let target = started.json()["round"]["data"]["teams"][0]["target"].as_u64().unwrap();
    app.post(format!("{path}/members")).await.assert_status(409);
    app.travel(4.seconds());
    let input = format!("{path}/rounds/{round}/inputs/1/{target}");
    app.post(&input).party(&players[0]).await.assert_ok();
    app.post(&input).party(&players[0]).await.assert_status(409);
    app.delete(format!("{path}/members/{}", ids[2]))
        .party(&host)
        .await
        .assert_ok();
    app.get(&path).party(&players[2]).await.assert_status(404);
    app.get(&path)
        .party(&host)
        .await
        .assert_ok()
        .assert_json_path("playlist.teams.0.players.1.number", 3)
        .assert_json_path("playlist.teams.0.wins", 0);
    app.travel(30.seconds());
    let stopped = app.delete(format!("{path}/playlist")).party(&host).await;
    stopped
        .assert_ok()
        .assert_json_path("playlist.completed", 1)
        .assert_json_path("playlist.teams.0.wins", 1)
        .assert_json_path("playlist.teams.1.wins", 0)
        .assert_json_path("playlist.cancelled", true);
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn round_robin_tournament_is_host_only_and_uses_frozen_pairs(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let path = format!("/api/rooms/{}", created.json()["code"].as_str().unwrap());
    let mut players = Vec::new();
    let mut ids = Vec::new();
    for _ in 0..4 {
        let joined = app.post(format!("{path}/members")).await;
        joined.assert_ok();
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        players.push(AdmissionAuth::from(&joined));
        app.post(format!("{path}/members/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
        ids.push(id);
    }
    let pending = app.post(format!("{path}/members")).await;
    pending.assert_ok();
    let pending_auth = AdmissionAuth::from(&pending);
    let pending_id = pending.json()["room"]["own_id"].as_str().unwrap().to_owned();
    let display = app.post(format!("{path}/displays")).await;
    display.assert_ok();
    let display_auth = AdmissionAuth::from(&display);
    let display_id = display.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{display_id}/approval"))
        .party(&host)
        .await
        .assert_ok();

    let tournament = format!("{path}/tournament/brain-battle");
    let before = app.get(&path).party(&host).await;
    before.assert_ok();
    let revision = before.json()["revision"].as_u64().unwrap();
    app.post(&tournament).party(&players[0]).await.assert_not_found();
    app.post(&tournament).party(&pending_auth).await.assert_not_found();
    app.post(&tournament).party(&display_auth).await.assert_not_found();
    for game in ["fast-tap", "circuit-relay", "signal-sprint", "sudoku"] {
        app.post(format!("{path}/tournament/{game}"))
            .party(&host)
            .await
            .assert_status(409);
    }
    let unchanged = app.get(&path).party(&host).await;
    unchanged.assert_ok();
    assert_eq!(unchanged.json()["revision"].as_u64().unwrap(), revision);
    assert!(unchanged.json()["playlist"].is_null());

    let started = app.post(&tournament).party(&host).await;
    started
        .assert_ok()
        .assert_json_path("playlist.format", "round-robin")
        .assert_json_path("playlist.completed", 0)
        .assert_json_path("playlist.current", 1)
        .assert_json_path("playlist.cancelled", false)
        .assert_json_path("round.game", "brain-battle");
    let started = started.json();
    assert_eq!(started["revision"].as_u64().unwrap(), revision + 1);
    assert_eq!(
        started["playlist"]["matches"],
        serde_json::json!([[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]])
    );
    assert_eq!(started["playlist"]["games"], serde_json::json!(vec!["brain-battle"; 6]));
    assert_eq!(
        started["playlist"]["ends_at"].as_i64().unwrap() - started["server_now_ms"].as_i64().unwrap(),
        187_000
    );
    let round = started["round"]["id"].as_str().unwrap().to_owned();
    let round_end = started["round"]["ends_at"].as_i64().unwrap();

    app.post(&tournament).party(&host).await.assert_status(409);
    app.post(format!("{path}/playlist/1/5/fast-tap"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/rounds/fast-tap"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/members/{pending_id}/approval"))
        .party(&host)
        .await
        .assert_status(409);

    let pending_view = app.get(&path).party(&pending_auth).await;
    pending_view.assert_ok();
    assert!(pending_view.json()["playlist"].is_null());
    assert!(pending_view.json()["round"].is_null());
    let display_view = app.get(&path).party(&display_auth).await;
    display_view.assert_ok();
    assert_eq!(display_view.json()["playlist"]["format"], "round-robin");
    assert_eq!(
        display_view.json()["playlist"]["matches"],
        serde_json::json!([[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]])
    );

    app.travel(3.seconds());
    for (player, can_answer) in [(&players[0], true), (&players[2], false)] {
        let view = app.get(&path).party(player).await;
        view.assert_ok();
        assert_eq!(view.json()["round"]["data"]["can_answer"], can_answer);
    }
    let display_view = app.get(&path).party(&display_auth).await;
    display_view.assert_ok();
    assert_eq!(display_view.json()["round"]["data"]["can_answer"], false);

    let input =
        |round_id: &str, sequence: u32, value: u32| format!("{path}/rounds/{round_id}/inputs/{sequence}/{value}");
    app.post(input(&round, 1, 0))
        .party(&players[2])
        .await
        .assert_status(409);
    app.post(input(&round, 2, 0))
        .party(&players[0])
        .await
        .assert_status(409);
    app.post(input("stale-round", 1, 0))
        .party(&players[0])
        .await
        .assert_status(409);
    app.post(input(&round, 1, 0)).party(&players[0]).await.assert_ok();
    app.post(input(&round, 1, 0))
        .party(&players[0])
        .await
        .assert_status(409);

    app.delete(format!("{path}/members/{}", ids[1]))
        .party(&host)
        .await
        .assert_ok();
    app.get(&path).party(&players[1]).await.assert_status(404);
    app.post(input(&round, 1, 0))
        .party(&players[1])
        .await
        .assert_status(404);
    let frozen = app.get(&path).party(&host).await;
    frozen.assert_ok();
    assert_eq!(
        frozen.json()["playlist"]["matches"],
        serde_json::json!([[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]])
    );
    assert_eq!(frozen.json()["playlist"]["scores"].as_array().unwrap().len(), 4);

    app.delete(format!("{path}/playlist"))
        .party(&players[0])
        .await
        .assert_not_found();
    app.delete(format!("{path}/playlist"))
        .party(&display_auth)
        .await
        .assert_not_found();

    let now = frozen.json()["server_now_ms"].as_i64().unwrap();
    app.travel((round_end - now).milliseconds());
    let completed = app.get(&path).party(&host).await;
    completed
        .assert_ok()
        .assert_json_path("playlist.completed", 1)
        .assert_json_path("playlist.cancelled", false);
    app.travel(6.seconds());
    let stopped = app.delete(format!("{path}/playlist")).party(&host).await;
    stopped
        .assert_ok()
        .assert_json_path("playlist.format", "round-robin")
        .assert_json_path("playlist.completed", 1)
        .assert_json_path("playlist.cancelled", true)
        .assert_json_path("playlist.finished", true);
    assert_eq!(
        stopped.json()["playlist"]["matches"],
        serde_json::json!([[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]])
    );
    assert!(stopped.json()["round"].is_null());
    for auth in [&players[0], &players[2], &display_auth] {
        app.get(&path)
            .party(auth)
            .await
            .assert_ok()
            .assert_json_path("playlist.cancelled", true)
            .assert_json_path("playlist.completed", 1);
    }
    app.post(input(&round, 2, 0))
        .party(&players[0])
        .await
        .assert_status(409);

    let series = app.post(format!("{path}/playlist/1/5/fast-tap")).party(&host).await;
    series.assert_ok().assert_json_path("playlist.format", "series");
    assert!(series.json()["playlist"]["matches"].is_null());
    app.delete(format!("{path}/playlist")).party(&host).await.assert_ok();
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn resumable_circuit_recovers_past_normal_deadline_and_completes_once(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let expires_at = created.json()["room"]["expires_at"].clone();
    let code = created.json()["code"].as_str().unwrap().to_owned();
    let path = format!("/api/rooms/{code}");
    let members = format!("{path}/members");
    let mut players = Vec::new();
    for _ in 0..2 {
        let joined = app.post(&members).await;
        joined.assert_ok();
        let auth = AdmissionAuth::from(&joined);
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        app.post(format!("{members}/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
        players.push(auth);
    }
    let pending_joined = app.post(&members).await;
    pending_joined.assert_ok();
    let pending = AdmissionAuth::from(&pending_joined);
    let pending_id = pending_joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    let display_joined = app.post(format!("{path}/displays")).await;
    display_joined.assert_ok();
    let display = AdmissionAuth::from(&display_joined);
    let display_id = display_joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{display_id}/approval"))
        .party(&host)
        .await
        .assert_ok();

    app.post(format!("{path}/resumable/circuit-relay"))
        .party(&players[0])
        .await
        .assert_not_found();
    app.post(format!("{path}/resumable/circuit-relay"))
        .party(&display)
        .await
        .assert_not_found();
    app.post(format!("{path}/resumable/fast-tap"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/resumable/brain-battle"))
        .party(&host)
        .await
        .assert_status(409);

    let started = app.post(format!("{path}/resumable/circuit-relay")).party(&host).await;
    started.assert_ok();
    let body = started.json();
    let opened = body["server_now_ms"].as_i64().unwrap();
    let deadline = opened + 900_000;
    let round = body["round"]["id"].as_str().unwrap().to_owned();
    assert_eq!(body["expires_at"], expires_at);
    assert_eq!(body["resumable"]["id"], round.as_str());
    assert_eq!(body["resumable"]["game"], "circuit-relay");
    assert_eq!(body["resumable"]["status"], "active");
    assert_eq!(body["resumable"]["deadline"], deadline);
    assert!(body["resumable"]["closed_at"].is_null());
    assert_eq!(body["round"]["starts_at"], opened + 3_000);
    assert_eq!(body["round"]["ends_at"], deadline);
    assert!(body["playlist"].is_null());
    assert!(body["completed_round"].is_null());

    let pending_view = app.get(&path).party(&pending).await;
    pending_view.assert_ok();
    assert!(pending_view.json()["resumable"].is_null());
    assert!(pending_view.json()["round"].is_null());
    assert!(pending_view.json()["completed_round"].is_null());

    for auth in [&players[0], &players[1], &display] {
        app.get(&path)
            .party(auth)
            .await
            .assert_ok()
            .assert_json_path("resumable.id", round.as_str())
            .assert_json_path("resumable.status", "active")
            .assert_json_path("resumable.deadline", deadline);
    }

    app.post(&members).await.assert_status(409);
    app.post(format!("{members}/{pending_id}/approval"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/resumable/circuit-relay"))
        .party(&host)
        .await
        .assert_status(409);
    app.post(format!("{path}/rounds/circuit-relay"))
        .party(&host)
        .await
        .assert_status(409);
    app.delete(format!("{path}/resumable/{round}"))
        .party(&players[0])
        .await
        .assert_not_found();
    app.delete(format!("{path}/resumable/stale-round"))
        .party(&host)
        .await
        .assert_status(409);

    app.travel(40.seconds());
    let recovered = app.get(&path).party(&players[0]).await;
    recovered
        .assert_ok()
        .assert_json_path("resumable.id", round.as_str())
        .assert_json_path("round.id", round.as_str())
        .assert_json_path("round.data.sequence", 1)
        .assert_json_path("round.data.progress", 0);
    let target = recovered.json()["round"]["data"]["target"].as_u64().unwrap();
    app.post(format!("{path}/rounds/{round}/inputs/1/{target}"))
        .party(&players[1])
        .await
        .assert_status(409);

    let input = format!("{path}/rounds/{round}/inputs/1/{target}");
    let (first, second) = tokio::join!(async { app.post(&input).party(&players[0]).await }, async {
        app.post(&input).party(&players[0]).await
    },);
    let mut statuses = vec![first.status().as_u16(), second.status().as_u16()];
    statuses.sort_unstable();
    assert_eq!(
        statuses,
        [200, 409],
        "exactly one same-sequence concurrent input may be accepted"
    );

    app.travel(40.seconds());
    let current = app.get(&path).party(&players[1]).await;
    current
        .assert_ok()
        .assert_json_path("round.data.progress", 1)
        .assert_json_path("round.data.sequence", 2);
    let target = current.json()["round"]["data"]["target"].as_u64().unwrap();
    let second_turn = app
        .post(format!("{path}/rounds/{round}/inputs/2/{target}"))
        .party(&players[1])
        .await;
    second_turn
        .assert_ok()
        .assert_json_path("round.data.progress", 2)
        .assert_json_path("resumable.status", "active");

    for sequence in 3..=6u32 {
        let actor = if sequence % 2 == 1 { &players[0] } else { &players[1] };
        let view = app.get(&path).party(actor).await;
        view.assert_ok();
        assert_eq!(view.json()["round"]["id"], round.as_str());
        let target = view.json()["round"]["data"]["target"].as_u64().unwrap();
        app.post(format!("{path}/rounds/{round}/inputs/{sequence}/{target}"))
            .party(actor)
            .await
            .assert_ok();
    }

    let host_view = app.get(&path).party(&host).await;
    host_view.assert_ok();
    let terminal = host_view.json();
    assert_eq!(terminal["expires_at"], expires_at);
    assert_eq!(terminal["resumable"]["status"], "completed");
    assert_eq!(terminal["resumable"]["closed_at"], terminal["server_now_ms"]);
    assert_eq!(terminal["round"]["ends_at"], terminal["resumable"]["closed_at"]);
    assert!(terminal["round"]["next_refresh_at"].is_null());
    assert_eq!(
        terminal["completed_round"]["ends_at"],
        terminal["resumable"]["closed_at"]
    );
    assert_eq!(terminal["completed_round"]["game_version"], "0.4.0");
    assert_eq!(terminal["completed_round"]["outcome"]["relationship"], "cooperative");
    assert_eq!(terminal["completed_round"]["outcome"]["progress"], 6);
    assert_eq!(terminal["completed_round"]["outcome"]["goal"], 6);
    for auth in [&players[0], &players[1], &display] {
        let view = app.get(&path).party(auth).await;
        view.assert_ok();
        assert_eq!(view.json()["resumable"], terminal["resumable"]);
        assert_eq!(view.json()["completed_round"], terminal["completed_round"]);
        assert_eq!(view.json()["round"]["ends_at"], terminal["round"]["ends_at"]);
    }
    let results = app.get(format!("{path}/results")).party(&host).await;
    results.assert_ok();
    assert_eq!(results.json().as_array().unwrap().len(), 1);
    assert_eq!(results.json()[0], terminal["completed_round"]);

    app.post(format!("{path}/rounds/{round}/inputs/7/0"))
        .party(&players[0])
        .await
        .assert_status(409);
    app.post(format!("{path}/rounds/brain-battle"))
        .party(&host)
        .await
        .assert_ok();
    let replacement = app.get(&path).party(&host).await;
    replacement.assert_ok();
    assert!(replacement.json()["resumable"].is_null());
    assert_eq!(replacement.json()["expires_at"], expires_at);
    app.delete(&path).party(&host).await.assert_ok();
}

#[laravel::test(app = app::testing::create_without_database)]
async fn resumable_cancellation_is_exact_stale_cancel_is_ignored_and_expiry_awards_nothing(app: Application) {
    app.freeze_time();
    let created = app.post("/api/rooms").await;
    created.assert_ok();
    let host = AdmissionAuth::from(&created);
    let expires_at = created.json()["room"]["expires_at"].clone();
    let code = created.json()["code"].as_str().unwrap().to_owned();
    let path = format!("/api/rooms/{code}");
    let members = format!("{path}/members");
    let mut players = Vec::new();
    for _ in 0..2 {
        let joined = app.post(&members).await;
        joined.assert_ok();
        let auth = AdmissionAuth::from(&joined);
        let id = joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
        app.post(format!("{members}/{id}/approval"))
            .party(&host)
            .await
            .assert_ok();
        players.push(auth);
    }
    let display_joined = app.post(format!("{path}/displays")).await;
    display_joined.assert_ok();
    let display = AdmissionAuth::from(&display_joined);
    let display_id = display_joined.json()["room"]["own_id"].as_str().unwrap().to_owned();
    app.post(format!("{path}/members/{display_id}/approval"))
        .party(&host)
        .await
        .assert_ok();

    let started = app.post(format!("{path}/resumable/circuit-relay")).party(&host).await;
    started.assert_ok();
    let first = started.json()["resumable"]["id"].as_str().unwrap().to_owned();
    app.travel(40.seconds());
    let view = app.get(&path).party(&players[0]).await;
    view.assert_ok();
    let target = view.json()["round"]["data"]["target"].as_u64().unwrap();
    app.post(format!("{path}/rounds/{first}/inputs/1/{target}"))
        .party(&players[0])
        .await
        .assert_ok()
        .assert_json_path("round.data.progress", 1);

    app.delete(format!("{path}/resumable/stale-round"))
        .party(&host)
        .await
        .assert_status(409);
    let cancelled = app.delete(format!("{path}/resumable/{first}")).party(&host).await;
    cancelled
        .assert_ok()
        .assert_json_path("resumable.status", "cancelled")
        .assert_json_path("resumable.id", first.as_str());
    let cancelled_body = cancelled.json();
    assert_eq!(
        cancelled_body["resumable"]["closed_at"],
        cancelled_body["server_now_ms"]
    );
    assert!(cancelled_body["round"].is_null());
    assert!(cancelled_body["completed_round"].is_null());
    assert_eq!(cancelled_body["expires_at"], expires_at);
    for auth in [&players[0], &players[1], &display] {
        let view = app.get(&path).party(auth).await;
        view.assert_ok();
        assert_eq!(view.json()["resumable"], cancelled_body["resumable"]);
        assert!(view.json()["round"].is_null());
        assert!(view.json()["completed_round"].is_null());
    }
    let results = app.get(format!("{path}/results")).party(&host).await;
    results.assert_ok();
    assert_eq!(results.json(), serde_json::json!([]));
    app.delete(format!("{path}/resumable/{first}"))
        .party(&host)
        .await
        .assert_status(409);

    app.travel(5.seconds());
    let replacement = app.post(format!("{path}/resumable/circuit-relay")).party(&host).await;
    replacement.assert_ok();
    let second = replacement.json()["resumable"]["id"].as_str().unwrap().to_owned();
    assert_ne!(first, second);
    app.delete(format!("{path}/resumable/{first}"))
        .party(&host)
        .await
        .assert_status(409);
    app.get(&path)
        .party(&host)
        .await
        .assert_ok()
        .assert_json_path("resumable.id", second.as_str())
        .assert_json_path("resumable.status", "active")
        .assert_json_path("round.id", second.as_str());
    let second_cancelled = app.delete(format!("{path}/resumable/{second}")).party(&host).await;
    second_cancelled
        .assert_ok()
        .assert_json_path("resumable.status", "cancelled");

    app.travel(5.seconds());
    let expiring = app.post(format!("{path}/resumable/circuit-relay")).party(&host).await;
    expiring.assert_ok();
    let expiring_body = expiring.json();
    let third = expiring_body["resumable"]["id"].as_str().unwrap().to_owned();
    let deadline = expiring_body["resumable"]["deadline"].as_i64().unwrap();
    app.travel(899.seconds());
    let late = app.get(&path).party(&players[0]).await;
    late.assert_ok().assert_json_path("resumable.status", "active");
    let target = late.json()["round"]["data"]["target"].as_u64().unwrap();
    app.post(format!("{path}/rounds/{third}/inputs/1/{target}"))
        .party(&players[0])
        .await
        .assert_ok();
    app.travel(1.seconds());
    let expired = app.get(&path).party(&host).await;
    expired.assert_ok();
    assert_eq!(expired.json()["resumable"]["status"], "expired");
    assert_eq!(expired.json()["resumable"]["closed_at"], deadline);
    assert!(expired.json()["round"].is_null());
    assert!(expired.json()["completed_round"].is_null());
    assert_eq!(expired.json()["expires_at"], expires_at);
    let results = app.get(format!("{path}/results")).party(&host).await;
    results.assert_ok();
    assert_eq!(results.json(), serde_json::json!([]));
    app.post(format!("{path}/rounds/{third}/inputs/2/0"))
        .party(&players[1])
        .await
        .assert_status(409);
    app.post(format!("{path}/rounds/brain-battle"))
        .party(&host)
        .await
        .assert_ok();
    app.delete(&path).party(&host).await.assert_ok();
}
