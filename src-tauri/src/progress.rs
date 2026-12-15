use crate::error::{AppError, AppResult};
use crate::logger::Logger;
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const INSTALL_PROGRESS_EVENT: &str = "install-progress";

#[derive(Clone)]
pub struct InstallProgress {
    app: Option<AppHandle>,
    job_id: String,
    cancel: Option<Arc<AtomicBool>>,
    logger: Option<Logger>,
    last_download_emit: Arc<Mutex<Instant>>,
}

impl std::fmt::Debug for InstallProgress {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("InstallProgress")
            .field("job_id", &self.job_id)
            .field("has_app", &self.app.is_some())
            .finish()
    }
}

impl Default for InstallProgress {
    fn default() -> Self {
        Self::new(None, String::new(), None, None)
    }
}

impl InstallProgress {
    pub fn new(
        app: Option<AppHandle>,
        job_id: String,
        cancel: Option<Arc<AtomicBool>>,
        logger: Option<Logger>,
    ) -> Self {
        let last_download_emit = Instant::now()
            .checked_sub(Duration::from_secs(5))
            .unwrap_or_else(Instant::now);
        Self {
            app,
            job_id,
            cancel,
            logger,
            last_download_emit: Arc::new(Mutex::new(last_download_emit)),
        }
    }

    pub fn emit(&self, stage: &str, fields: Value) {
        let Some(app) = &self.app else {
            return;
        };
        if self.job_id.is_empty() {
            return;
        }
        let mut object = match fields {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        object.insert("jobId".to_string(), Value::String(self.job_id.clone()));
        object.insert("stage".to_string(), Value::String(stage.to_string()));
        let _ = app.emit(INSTALL_PROGRESS_EVENT, Value::Object(object));
    }

    pub fn source_attempt(
        &self,
        transport: &str,
        outcome: &str,
        bytes: u64,
        elapsed_ms: u128,
        error: Option<&str>,
    ) {
        let mut fields = json!({
            "transport": transport,
            "status": outcome,
            "bytes": bytes,
            "elapsedMs": elapsed_ms,
        });
        if outcome == "trying" {
            fields["elapsedMs"] = json!(0);
        }
        if let Some(message) = error {
            fields["error"] = json!(message);
        }
        self.emit("source", fields.clone());
        if outcome == "trying" {
            return;
        }
        if let Some(logger) = &self.logger {
            let level = if outcome == "failed" { "warn" } else { "info" };
            logger.log(
                level,
                "install.source",
                json!({
                    "jobId": self.job_id,
                    "transport": transport,
                    "outcome": outcome,
                    "bytes": bytes,
                    "elapsedMs": elapsed_ms,
                }),
                error,
            );
        }
    }

    pub fn download(
        &self,
        transport: &str,
        bytes_downloaded: u64,
        bytes_total: Option<u64>,
        files_done: Option<u64>,
        files_total: Option<u64>,
    ) {
        let now = Instant::now();
        let at_end = bytes_total
            .map(|total| total > 0 && bytes_downloaded >= total)
            .unwrap_or(false)
            || matches!((files_done, files_total), (Some(done), Some(total)) if total > 0 && done >= total);
        if !at_end {
            if let Ok(mut last) = self.last_download_emit.lock() {
                if now.duration_since(*last) < Duration::from_millis(100) {
                    return;
                }
                *last = now;
            }
        }
        let mut fields = json!({
            "transport": transport,
            "bytesDownloaded": bytes_downloaded,
        });
        if let Some(total) = bytes_total {
            fields["bytesTotal"] = json!(total);
        }
        if let Some(done) = files_done {
            fields["filesDone"] = json!(done);
        }
        if let Some(total) = files_total {
            fields["filesTotal"] = json!(total);
        }
        if bytes_total.is_none() && files_total.is_none() {
            fields["indeterminate"] = json!(true);
        }
        self.emit("download", fields);
    }

    pub fn ensure_active(&self) -> AppResult<()> {
        if self
            .cancel
            .as_ref()
            .map(|flag| flag.load(Ordering::SeqCst))
            .unwrap_or(false)
        {
            Err(AppError::new("installation cancelled", "CANCELLED"))
        } else {
            Ok(())
        }
    }
}
