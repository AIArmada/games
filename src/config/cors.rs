use laravel::config;
use laravel::config::cors::Cors;

#[config::section]
fn cors() -> Cors {
    Cors {
        paths: Vec::new(),
        ..Cors::default()
    }
}
