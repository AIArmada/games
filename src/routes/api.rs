use laravel::http::MiddlewareGroup;
use laravel::http::middleware::{LimitBody, LimitUploads, Throttle};
use laravel::prelude::*;

use crate::features::{catalog, rooms::http as rooms};

pub fn routes(route: &mut Router) {
    route.get("/games", async || Json(catalog::games()));

    let private = MiddlewareGroup::new()
        .with(rooms::private_response)
        .with(rooms::room_boundary)
        .with(LimitBody::bytes(4_096))
        .with(LimitUploads::bytes(4_096));

    route.middleware(private).group(|route| {
        route
            .post("/room-broadcast/auth", rooms::channels())
            .middleware(Throttle::per_minute(108).bucket("room-subscribe"));

        route
            .post("/rooms", rooms::create)
            .middleware(Throttle::per_minute(10).bucket("room-create"));
        route
            .post("/rooms/{code}/members", rooms::join)
            .middleware(Throttle::per_minute(20).bucket("room-join"));
        route
            .post("/rooms/{code}/displays", rooms::join_display)
            .middleware(Throttle::per_minute(20).bucket("room-join"));
        route
            .get("/rooms/{code}", rooms::show)
            .middleware(Throttle::per_second(72).bucket("room-read"));
        route
            .get("/rooms/{code}/results", rooms::results)
            .middleware(Throttle::per_minute(30).bucket("room-results"));
        route
            .get("/rooms/{code}/rounds/{id}/ws", rooms::ws)
            .middleware(Throttle::per_minute(108).bucket("room-stream"));
        route
            .post("/rooms/{code}/members/{id}/approval", rooms::approve)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .delete("/rooms/{code}/members/{id}", rooms::remove)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .post("/rooms/{code}/lock", rooms::lock)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .delete("/rooms/{code}/lock", rooms::unlock)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .delete("/rooms/{code}", rooms::close)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));

        route
            .delete("/rooms/{code}/admission", rooms::leave)
            .middleware(Throttle::per_minute(30).bucket("room-leave"));

        route
            .post(
                "/rooms/{code}/playlist/{minutes}/{break_seconds}/{games}",
                rooms::start_playlist,
            )
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .delete("/rooms/{code}/playlist", rooms::stop_playlist)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .post("/rooms/{code}/tournament/{game}", rooms::start_tournament)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .post("/rooms/{code}/rounds/{game}", rooms::start_round)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .post("/rooms/{code}/resumable/{game}", rooms::start_resumable)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .delete("/rooms/{code}/resumable/{id}", rooms::stop_resumable)
            .middleware(Throttle::per_minute(180).bucket("room-manage"));
        route
            .post("/rooms/{code}/rounds/{id}/inputs/{sequence}/{value}", rooms::input)
            .middleware(Throttle::per_second(320).bucket("room-input"));
    });
}
