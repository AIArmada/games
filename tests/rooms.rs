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
