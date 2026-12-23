use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("File system error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Tauri error: {0}")]
    Tauri(#[from] tauri::Error),
    #[error("{0}")]
    Validation(String),
    #[error("{0}")]
    Data(String),
    #[error("{0}")]
    NotFound(String),
    #[error("Could not open link: {0}")]
    OpenLink(String),
    #[error("Could not open file: {0}")]
    OpenFile(String),
    #[error("Terminal error: {0}")]
    Terminal(String),
    #[error("{0}")]
    Update(String),
    #[error("Could not resolve the app data folder: {0}")]
    AppData(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
