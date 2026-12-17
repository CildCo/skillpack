use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};
use std::fmt;

#[derive(Debug, Clone)]
pub struct AppError {
    pub message: String,
    pub code: String,
}

impl AppError {
    pub fn new(message: impl Into<String>, code: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code: code.into(),
        }
    }

    pub fn config(message: impl Into<String>) -> Self {
        Self::new(message, "CONFIG")
    }

    pub fn environment(message: impl Into<String>) -> Self {
        Self::new(message, "ENVIRONMENT")
    }

    pub fn invalid_skill(message: impl Into<String>) -> Self {
        Self::new(message, "INVALID_SKILL")
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(message, "CONFLICT")
    }

    pub fn audit(message: impl Into<String>) -> Self {
        Self::new(message, "AUDIT")
    }

    pub fn permission(message: impl Into<String>) -> Self {
        Self::new(message, "PERMISSION")
    }

    pub fn content_blocked(message: impl Into<String>) -> Self {
        Self::new(message, "CONTENT_BLOCKED")
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for AppError {}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("message", &self.message)?;
        state.serialize_field("code", &self.code)?;
        state.end()
    }
}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        AppError::environment(error.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(error: serde_json::Error) -> Self {
        AppError::config(error.to_string())
    }
}

impl From<serde_yaml::Error> for AppError {
    fn from(error: serde_yaml::Error) -> Self {
        AppError::config(error.to_string())
    }
}

impl From<reqwest::Error> for AppError {
    fn from(error: reqwest::Error) -> Self {
        AppError::environment(error.to_string())
    }
}

impl From<url::ParseError> for AppError {
    fn from(error: url::ParseError) -> Self {
        AppError::config(error.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_message_and_code() {
        let value = serde_json::to_value(AppError::content_blocked("blocked")).unwrap();
        assert_eq!(value["message"], "blocked");
        assert_eq!(value["code"], "CONTENT_BLOCKED");
    }

    #[test]
    fn content_blocked_uses_stable_code() {
        let error = AppError::content_blocked("content check blocked the installation");
        assert_eq!(error.code, "CONTENT_BLOCKED");
        assert_eq!(error.message, "content check blocked the installation");
    }
}
