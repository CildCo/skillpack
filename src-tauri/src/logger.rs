use crate::util::now_iso;
use serde_json::{json, Map, Value};
use std::fs::{self, OpenOptions};
use std::future::Future;
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};

const MAX_BYTES: u64 = 1024 * 1024;

tokio::task_local! {
    static ACTION_ID: String;
}

pub async fn with_action_id<F>(action_id: String, fut: F) -> F::Output
where
    F: Future,
{
    ACTION_ID.scope(action_id, fut).await
}

fn current_action_id() -> Option<String> {
    ACTION_ID.try_with(|value| value.clone()).ok()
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
}
