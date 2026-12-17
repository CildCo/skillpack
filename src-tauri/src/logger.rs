use crate::util::now_iso;
use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::fs::{self, OpenOptions};
use std::future::Future;
use std::io::Write;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};

const MAX_BYTES: u64 = 1024 * 1024;

thread_local! {
    static ACTION_ID: RefCell<Option<String>> = const { RefCell::new(None) };
}

struct ActionReset(Option<String>);

impl Drop for ActionReset {
    fn drop(&mut self) {
        let previous = self.0.take();
        ACTION_ID.with(|cell| *cell.borrow_mut() = previous);
    }
}

pub struct ActionFuture<F> {
    action_id: String,
    future: F,
}

impl<F: Future> Future for ActionFuture<F> {
    type Output = F::Output;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<F::Output> {
        // SAFETY: `future` is never moved out of the pinned wrapper.
        let this = unsafe { self.get_unchecked_mut() };
        let previous =
            ACTION_ID.with(|cell| cell.borrow_mut().replace(this.action_id.clone()));
        let _reset = ActionReset(previous);
        let future = unsafe { Pin::new_unchecked(&mut this.future) };
        future.poll(cx)
    }
}

pub fn with_action_id<F>(action_id: String, fut: F) -> ActionFuture<F>
where
    F: Future,
{
    ActionFuture {
        action_id,
        future: fut,
    }
}

pub(crate) fn current_action_id() -> Option<String> {
    ACTION_ID.with(|cell| cell.borrow().clone())
}

pub(crate) fn spawn_with_action_id<F>(
    action_id: Option<String>,
    fut: F,
) -> tokio::task::JoinHandle<F::Output>
where
    F: Future + Send + 'static,
    F::Output: Send + 'static,
{
    tokio::spawn(async move {
        match action_id {
            Some(action_id) => with_action_id(action_id, fut).await,
            None => fut.await,
        }
    })
}

#[derive(Clone)]
pub struct Logger {
    pub dir: String,
    pub file: String,
    lock: Arc<Mutex<()>>,
}

impl Logger {
    pub fn new(home: &str) -> Self {
        let dir = Path::new(home)
            .join(".skillpack")
            .join("logs")
            .to_string_lossy()
            .to_string();
        let file = Path::new(&dir)
            .join("app.log")
            .to_string_lossy()
            .to_string();
        Self {
            dir,
            file,
            lock: Arc::new(Mutex::new(())),
        }
    }

    pub fn log(&self, level: &str, event: &str, fields: Value, error: Option<&str>) {
        let _guard = self.lock.lock();
        let mut entry = Map::new();
        entry.insert("time".to_string(), Value::String(now_iso()));
        entry.insert("level".to_string(), Value::String(level.to_string()));
        entry.insert("event".to_string(), Value::String(event.to_string()));
        if let Value::Object(map) = fields {
            for (key, value) in map {
                entry.insert(key, value);
            }
        }
        if !entry.contains_key("actionId") {
            if let Some(action_id) = current_action_id() {
                entry.insert("actionId".to_string(), Value::String(action_id));
            }
        }
        if let Some(message) = error {
            entry.insert(
                "error".to_string(),
                json!({
                    "name": "Error",
                    "message": message,
                }),
            );
        }
        let line = format!(
            "{}\n",
            serde_json::to_string(&Value::Object(entry)).unwrap_or_else(|_| {
                format!(
                    "{{\"time\":\"{}\",\"level\":\"{}\",\"event\":\"{}\"}}",
                    now_iso(),
                    level,
                    event
                )
            })
        );
        let _ = fs::create_dir_all(&self.dir);
        if let Ok(metadata) = fs::metadata(&self.file) {
            if metadata.len() > MAX_BYTES {
                let _ = fs::remove_file(format!("{}.1", self.file));
                let _ = fs::rename(&self.file, format!("{}.1", self.file));
            }
        }
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.file)
        {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn attaches_action_id_inside_scope_without_overwriting() {
        let home = std::env::temp_dir().join(format!(
            "skillpack-logger-test-{}",
            crate::util::random_suffix()
        ));
        let logger = Logger::new(&home.to_string_lossy());
        with_action_id("act-123".to_string(), async {
            logger.log("info", "test.event", json!({ "value": 1 }), None);
            logger.log("info", "test.explicit", json!({ "actionId": "keep" }), None);
        })
        .await;
        logger.log("info", "test.outside", json!({}), None);
        let raw = std::fs::read_to_string(&logger.file).unwrap();
        let lines: Vec<Value> = raw
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(lines[0]["actionId"], "act-123");
        assert_eq!(lines[1]["actionId"], "keep");
        assert!(lines[2].get("actionId").is_none());
        let _ = std::fs::remove_dir_all(home);
    }

    #[tokio::test]
    async fn action_id_scope_survives_awaits_and_restores() {
        let home = std::env::temp_dir().join(format!(
            "skillpack-logger-await-test-{}",
            crate::util::random_suffix()
        ));
        let logger = Logger::new(&home.to_string_lossy());
        with_action_id("act-await".to_string(), async {
            logger.log("info", "test.before", json!({}), None);
            tokio::task::yield_now().await;
            logger.log("info", "test.after", json!({}), None);
        })
        .await;
        logger.log("info", "test.outside", json!({}), None);
        let raw = std::fs::read_to_string(&logger.file).unwrap();
        let lines: Vec<Value> = raw
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(lines[0]["actionId"], "act-await");
        assert_eq!(lines[1]["actionId"], "act-await");
        assert!(lines[2].get("actionId").is_none());
        let _ = std::fs::remove_dir_all(home);
    }

    #[tokio::test]
    async fn background_spawn_inherits_captured_action_id() {
        let home = std::env::temp_dir().join(format!(
            "skillpack-logger-bg-test-{}",
            crate::util::random_suffix()
        ));
        let logger = Logger::new(&home.to_string_lossy());
        let spawned_logger = logger.clone();
        let handle = with_action_id("act-bg".to_string(), async move {
            spawn_with_action_id(current_action_id(), async move {
                spawned_logger.log("info", "test.bg", json!({}), None);
            })
        })
        .await;
        handle.await.unwrap();
        let raw = std::fs::read_to_string(&logger.file).unwrap();
        let lines: Vec<Value> = raw
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(lines[0]["event"], "test.bg");
        assert_eq!(lines[0]["actionId"], "act-bg");
        let _ = std::fs::remove_dir_all(home);
    }
}
