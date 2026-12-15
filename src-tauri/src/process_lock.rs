use crate::error::{AppError, AppResult};
use crate::util::now_iso;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::fs;
use tokio::io::AsyncWriteExt;

const DEFAULT_TIMEOUT_MS: u64 = 10_000;
const POLL_MIN_MS: u64 = 120;
const POLL_JITTER_MS: u64 = 120;
const REMOTE_STALE_MS: i64 = 15 * 60 * 1000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockRecord {
    token: String,
    pid: u32,
    host: String,
    started_at: String,
}

fn queues() -> &'static Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>> {
    static QUEUES: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    QUEUES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn local_mutex(home: &str) -> Arc<tokio::sync::Mutex<()>> {
    let mut map = queues().lock().expect("lock queue mutex");
    map.entry(home.to_string())
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

pub fn ops_lock_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("ops.lock")
        .to_string_lossy()
        .to_string()
}

fn is_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !handle.is_null() {
                CloseHandle(handle);
                return true;
            }
            false
        }
    }
    #[cfg(not(windows))]
    {
        Path::new(&format!("/proc/{pid}")).exists()
    }
}

async fn read_record(path: &str) -> Option<LockRecord> {
    let raw = fs::read_to_string(path).await.ok()?;
    serde_json::from_str::<LockRecord>(&raw).ok()
}

async fn acquire_file_lock(home: &str, timeout_ms: u64) -> AppResult<LockRecord> {
    let path = ops_lock_path(home);
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).await?;
    }
    let record = LockRecord {
        token: uuid::Uuid::new_v4().to_string(),
        pid: std::process::id(),
        host: hostname::get()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default(),
        started_at: now_iso(),
    };
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    loop {
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .await
        {
            Ok(mut file) => {
                let line = format!("{}\n", serde_json::to_string(&record)?);
                file.write_all(line.as_bytes()).await?;
                file.flush().await?;
                return Ok(record);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
        let existing = read_record(&path).await;
        let Some(existing) = existing else {
            if Instant::now() >= deadline {
                return Err(AppError::config(
                    "skillpack operation lock is unreadable; remove .skillpack/ops.lock and retry",
                ));
            }
            tokio::time::sleep(Duration::from_millis(POLL_MIN_MS)).await;
            continue;
        };
        let same_host = existing.host == record.host;
        let started_ms = chrono::DateTime::parse_from_rfc3339(&existing.started_at)
            .map(|value| value.timestamp_millis())
            .ok();
        let now_ms = chrono::Utc::now().timestamp_millis();
        let stale = if same_host {
            !is_alive(existing.pid)
        } else {
            started_ms
                .map(|started| now_ms - started > REMOTE_STALE_MS)
                .unwrap_or(true)
        };
        if stale {
            if let Some(current) = read_record(&path).await {
                if current.token == existing.token {
                    let _ = fs::remove_file(&path).await;
                }
            }
            continue;
        }
        if Instant::now() >= deadline {
            return Err(AppError::conflict(
                "another skillpack instance is modifying skills; try again shortly",
            ));
        }
        let jitter = (uuid::Uuid::new_v4().as_bytes()[0] as u64 % POLL_JITTER_MS) + 1;
        tokio::time::sleep(Duration::from_millis(POLL_MIN_MS + jitter)).await;
    }
}

async fn release_file_lock(home: &str, record: &LockRecord) {
    let path = ops_lock_path(home);
    if let Some(current) = read_record(&path).await {
        if current.token == record.token {
            let _ = fs::remove_file(&path).await;
        }
    }
}

pub async fn with_process_lock<F, Fut, T>(home: &str, timeout_ms: Option<u64>, f: F) -> AppResult<T>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = AppResult<T>>,
{
    let local = local_mutex(home);
    let _local_guard = local.lock().await;
    let record = acquire_file_lock(home, timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS)).await?;
    let result = f().await;
    release_file_lock(home, &record).await;
    result
}
