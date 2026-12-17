use serde::Serialize;
use serde_json::{Map, Value};
use std::path::Path;
use tokio::fs;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

const MAX_TAIL_BYTES: u64 = 128 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEntry {
    pub time: String,
    pub level: String,
    pub event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_id: Option<String>,
    pub data: Map<String, Value>,
}

fn parse_line(line: &str) -> Option<ActivityEntry> {
    let value: Value = serde_json::from_str(line).ok()?;
    let object = value.as_object()?;
    let time = object.get("time")?.as_str()?.to_string();
    let event = object.get("event")?.as_str()?.to_string();
    let level = object
        .get("level")
        .and_then(Value::as_str)
        .unwrap_or("info")
        .to_string();
    let action_id = object
        .get("actionId")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let mut data = Map::new();
    for (key, value) in object {
        if !matches!(key.as_str(), "time" | "level" | "event" | "actionId") {
            data.insert(key.clone(), value.clone());
        }
    }
    Some(ActivityEntry {
        time,
        level,
        event,
        action_id,
        data,
    })
}

async fn read_tail(path: &Path) -> Vec<String> {
    let Ok(mut file) = fs::File::open(path).await else {
        return Vec::new();
    };
    let Ok(metadata) = file.metadata().await else {
        return Vec::new();
    };
    let start = metadata.len().saturating_sub(MAX_TAIL_BYTES);
    if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return Vec::new();
    }
    let mut buffer = Vec::new();
    if file.read_to_end(&mut buffer).await.is_err() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&buffer);
    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    lines
}

pub async fn recent_activity(home: &str, limit: usize) -> Vec<ActivityEntry> {
    let limit = limit.clamp(1, 200);
    let dir = Path::new(home).join(".skillpack").join("logs");
    let mut entries = Vec::new();
    for name in ["app.log", "app.log.1"] {
        let lines = read_tail(&dir.join(name)).await;
        for line in lines.iter().rev() {
            if let Some(entry) = parse_line(line) {
                entries.push(entry);
                if entries.len() >= limit {
                    return entries;
                }
            }
        }
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn home_with_logs(lines: &[&str]) -> String {
        let home = std::env::temp_dir().join(format!(
            "skillpack-activity-test-{}",
            crate::util::random_suffix()
        ));
        fs::create_dir_all(home.join(".skillpack").join("logs")).unwrap();
        fs::write(
            home.join(".skillpack").join("logs").join("app.log"),
            lines.join("\n"),
        )
        .unwrap();
        home.to_string_lossy().to_string()
    }

    #[tokio::test]
    async fn parses_newest_first_and_limits() {
        let home = home_with_logs(&[
            r#"{"time":"2026-12-17T00:00:01Z","level":"info","event":"registry.refresh","actionId":"a1","entries":3}"#,
            "not json",
            r#"{"time":"2026-12-17T00:00:02Z","level":"error","event":"ipc.error","error":{"name":"Error","message":"boom"},"code":"CONTENT_BLOCKED"}"#,
        ]);
        let rows = recent_activity(&home, 10).await;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].event, "ipc.error");
        assert_eq!(rows[0].level, "error");
        assert_eq!(rows[0].data["code"], "CONTENT_BLOCKED");
        assert_eq!(rows[1].event, "registry.refresh");
        assert_eq!(rows[1].action_id.as_deref(), Some("a1"));
        assert_eq!(rows[1].data["entries"], 3);
        let one = recent_activity(&home, 1).await;
        assert_eq!(one.len(), 1);
        let _ = fs::remove_dir_all(&home);
    }

    #[tokio::test]
    async fn falls_back_to_previous_rotated_log() {
        let home = home_with_logs(&[
            r#"{"time":"2026-12-17T00:00:02Z","level":"info","event":"favorites.set","count":1}"#,
        ]);
        fs::write(
            std::path::Path::new(&home)
                .join(".skillpack")
                .join("logs")
                .join("app.log.1"),
            r#"{"time":"2026-12-17T00:00:01Z","level":"info","event":"config.set","theme":"dark"}"#,
        )
        .unwrap();
        let rows = recent_activity(&home, 2).await;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].event, "favorites.set");
        assert_eq!(rows[1].event, "config.set");
        let _ = fs::remove_dir_all(&home);
    }

    #[tokio::test]
    async fn handles_large_log_with_partial_first_line() {
        let mut lines = Vec::new();
        for index in 0..3000 {
            lines.push(format!(
                r#"{{"time":"2026-12-17T00:00:01Z","level":"info","event":"test.event","index":{index}}}"#
            ));
        }
        let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
        let home = home_with_logs(&refs);
        let rows = recent_activity(&home, 5).await;
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[0].data["index"], 2999);
        assert_eq!(rows[4].data["index"], 2995);
        let _ = fs::remove_dir_all(&home);
    }
}
