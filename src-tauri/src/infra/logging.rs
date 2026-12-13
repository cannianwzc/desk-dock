use std::fs;
use std::path::Path;
use std::sync::Mutex;

use tracing_appender::non_blocking::{NonBlockingBuilder, WorkerGuard};
use tracing_appender::rolling::{Builder as RollingBuilder, Rotation};
use tracing_subscriber::fmt::layer;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::EnvFilter;

static LOG_GUARD: Mutex<Option<WorkerGuard>> = Mutex::new(None);

/// Initializes lightweight structured file logging (`<app_data_dir>/logs/deskdock.log`) with
/// automatic daily rotation (max 7 files), a slim ~32 KB ring buffer (1024 lines instead of
/// default 128k lines / ~4.1 MB), and a global panic hook.
pub fn init_logging(app_data_dir: &Path) {
    let logs_dir = app_data_dir.join("logs");
    let _ = fs::create_dir_all(&logs_dir);

    let Ok(file_appender) = RollingBuilder::new()
        .rotation(Rotation::DAILY)
        .filename_prefix("deskdock.log")
        .max_log_files(7)
        .build(&logs_dir)
    else {
        install_panic_hook();
        return;
    };

    let (non_blocking, guard) = NonBlockingBuilder::default()
        .buffered_lines_limit(1024)
        .lossy(true)
        .finish(file_appender);

    if let Ok(mut slot) = LOG_GUARD.lock() {
        *slot = Some(guard);
    }

    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("desk_dock_lib=info,warn"));

    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(layer().with_writer(non_blocking).with_ansi(false))
        .try_init();

    install_panic_hook();
    tracing::info!(logs_dir = %logs_dir.display(), "DeskDock logging initialized");
}

/// Drops the non-blocking log worker guard on graceful shutdown so final exit logs flush to disk.
pub fn flush_and_shutdown_logging() {
    if let Ok(mut slot) = LOG_GUARD.lock() {
        let _ = slot.take();
    }
}

fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info.location().map_or_else(
            || "<unknown>".to_string(),
            |loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()),
        );
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| (*s).to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "<non-string panic>".to_string());

        tracing::error!(
            thread = std::thread::current().name().unwrap_or("unnamed"),
            location = %location,
            payload = %payload,
            "Unhandled Rust panic captured"
        );
        default_hook(info);
    }));
}
