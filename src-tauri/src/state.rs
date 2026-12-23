use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use crate::backup;
use crate::error::{AppError, AppResult};
use crate::settings::{self, Settings};
use crate::terminal::TerminalManager;

pub struct AppState {
    db: Mutex<Connection>,
    data_dir: PathBuf,
    startup_error: Option<String>,
    terminals: TerminalManager,
    settings: Mutex<Settings>,
    pending_action: Mutex<Option<String>>,
}

impl AppState {
    pub fn new(conn: Connection, data_dir: PathBuf) -> Self {
        let settings = settings::load(&data_dir);
        Self {
            db: Mutex::new(conn),
            data_dir,
            startup_error: None,
            terminals: TerminalManager::default(),
            settings: Mutex::new(settings),
            pending_action: Mutex::new(None),
        }
    }

    pub fn broken(conn: Connection, data_dir: PathBuf, message: String) -> Self {
        let settings = settings::load(&data_dir);
        Self {
            db: Mutex::new(conn),
            data_dir,
            startup_error: Some(message),
            terminals: TerminalManager::default(),
            settings: Mutex::new(settings),
            pending_action: Mutex::new(None),
        }
    }

    pub fn set_pending_action(&self, action: &str) {
        if let Ok(mut guard) = self.pending_action.lock() {
            *guard = Some(action.to_owned());
        }
    }

    pub fn take_pending_action(&self) -> Option<String> {
        self.pending_action
            .lock()
            .ok()
            .and_then(|mut guard| guard.take())
    }

    pub fn settings(&self) -> AppResult<Settings> {
        self.settings
            .lock()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::Validation("Settings lock failed.".to_owned()))
    }

    pub fn save_settings(&self, next: Settings) -> AppResult<Settings> {
        let next = next.validate()?;
        let mut guard = self
            .settings
            .lock()
            .map_err(|_| AppError::Validation("Settings lock failed.".to_owned()))?;
        settings::save(&self.data_dir, &next)?;
        *guard = next.clone();
        Ok(next)
    }

    pub fn conn(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.db
            .lock()
            .map_err(|_| AppError::Validation("Database lock failed.".to_owned()))
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn attachments_dir(&self) -> PathBuf {
        self.data_dir.join("attachments")
    }

    pub fn backups_dir(&self) -> PathBuf {
        backup::backups_dir(&self.data_dir)
    }

    pub fn startup_error(&self) -> Option<&str> {
        self.startup_error.as_deref()
    }

    pub fn terminals(&self) -> &TerminalManager {
        &self.terminals
    }
}
