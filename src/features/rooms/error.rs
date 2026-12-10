use laravel::rate_limit::TooManyAttempts;

use super::api::RoomFailure;

impl From<laravel::Error> for RoomFailure {
    fn from(error: laravel::Error) -> Self {
        if let Some(limit) = error.downcast_ref::<TooManyAttempts>() {
            return Self::Throttled(Box::new(limit.clone()));
        }
        match error.status().as_u16() {
            404 => Self::Missing,
            409 => Self::Conflict,
            429 => Self::Capacity,
            503 => Self::Unavailable,
            status => Self::Unexpected {
                status,
                cause: error.into(),
            },
        }
    }
}

impl From<RoomFailure> for laravel::Error {
    fn from(failure: RoomFailure) -> Self {
        match failure {
            RoomFailure::Missing => laravel::abort(404),
            RoomFailure::Conflict => laravel::abort(409),
            RoomFailure::Capacity => laravel::abort(429),
            RoomFailure::Unavailable => laravel::abort(503),
            RoomFailure::Throttled(cause) => match cause.downcast::<TooManyAttempts>() {
                Ok(limit) => (*limit).into(),
                Err(cause) => laravel::Error::new(429, std::io::Error::other(cause)),
            },
            RoomFailure::Unexpected { status, cause } => laravel::Error::new(status, std::io::Error::other(cause)),
        }
    }
}
