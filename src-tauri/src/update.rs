use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::backup;
use crate::db;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

const NOT_CONFIGURED: &str = "Updates are not configured in this build.";

enum UpdatePhase {
    Idle,
    Available(Update),
    Downloading,
    Downloaded { update: Update, bytes: Vec<u8> },
    Installing,
}

pub struct UpdateState {
    configured: bool,
    current_version: String,
    phase: Mutex<UpdatePhase>,
}

impl UpdateState {
    fn new(configured: bool, current_version: String) -> Self {
        Self {
            configured,
            current_version,
            phase: Mutex::new(UpdatePhase::Idle),
        }
    }

    pub fn from_app(app: &AppHandle) -> Self {
        let configured = app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|value| value.as_object())
            .map(|config| {
                let has_pubkey = config
                    .get("pubkey")
                    .and_then(|value| value.as_str())
                    .is_some_and(|value| !value.trim().is_empty());
                let has_endpoint = config
                    .get("endpoints")
                    .and_then(|value| value.as_array())
                    .is_some_and(|items| {
                        items
                            .iter()
                            .any(|item| item.as_str().is_some_and(|value| !value.trim().is_empty()))
                    });
                has_pubkey && has_endpoint
            })
            .unwrap_or(false);
        Self::new(configured, app.package_info().version.to_string())
    }

    fn lock(&self) -> AppResult<MutexGuard<'_, UpdatePhase>> {
        self.phase
            .lock()
            .map_err(|_| AppError::Update("Update state lock failed.".to_owned()))
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current_version: String,
    pub configured: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub version: String,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadResult {
    pub version: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum UpdateDownloadEvent {
    Started,
    Progress { downloaded: u64, total: Option<u64> },
    Verifying,
}

fn update_error(action: &str, error: tauri_plugin_updater::Error) -> AppError {
    use tauri_plugin_updater::Error;
    match error {
        Error::EmptyEndpoints => AppError::Update(NOT_CONFIGURED.to_owned()),
        Error::ReleaseNotFound => {
            AppError::Update(format!("{action}: no update manifest was found."))
        }
        Error::Reqwest(_) | Error::Network(_) => AppError::Update(format!(
            "{action}. Check your internet connection and try again."
        )),
        other => AppError::Update(format!("{action}: {other}")),
    }
}

pub(crate) fn create_pre_update_snapshot(state: &AppState) -> AppResult<PathBuf> {
    if let Some(error) = state.startup_error() {
        return Err(AppError::Data(format!(
            "The workspace database is not open: {error}"
        )));
    }
    let conn = state.conn()?;
    db::verify_database(&conn)?;
    backup::create_snapshot(
        &conn,
        &state.backups_dir(),
        "pre-update",
        db::latest_version(),
    )
}

#[tauri::command]
pub fn update_status(updates: State<'_, UpdateState>) -> UpdateStatus {
    UpdateStatus {
        current_version: updates.current_version.clone(),
        configured: updates.configured,
    }
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    updates: State<'_, UpdateState>,
) -> AppResult<Option<UpdateInfo>> {
    if !updates.configured {
        return Err(AppError::Update(NOT_CONFIGURED.to_owned()));
    }
    let updater = app
        .updater_builder()
        .build()
        .map_err(|error| update_error("Could not start the updater", error))?;
    let found = updater
        .check()
        .await
        .map_err(|error| update_error("Could not check for updates", error))?;
    match found {
        Some(update) => {
            let info = UpdateInfo {
                current_version: update.current_version.clone(),
                version: update.version.clone(),
                notes: update.body.clone(),
            };
            *updates.lock()? = UpdatePhase::Available(update);
            Ok(Some(info))
        }
        None => {
            *updates.lock()? = UpdatePhase::Idle;
            Ok(None)
        }
    }
}

#[tauri::command]
pub async fn download_update(
    updates: State<'_, UpdateState>,
    on_event: Channel<UpdateDownloadEvent>,
) -> AppResult<UpdateDownloadResult> {
    if !updates.configured {
        return Err(AppError::Update(NOT_CONFIGURED.to_owned()));
    }
    let update = {
        let mut phase = updates.lock()?;
        let current = std::mem::replace(&mut *phase, UpdatePhase::Downloading);
        match current {
            UpdatePhase::Available(update) => update,
            other => {
                *phase = other;
                return Err(AppError::Update(
                    "Check for updates before downloading an update.".to_owned(),
                ));
            }
        }
    };
    let mut downloaded = 0u64;
    let mut started = false;
    let result = update
        .download(
            |chunk_length, total| {
                if !started {
                    started = true;
                    let _ = on_event.send(UpdateDownloadEvent::Started);
                }
                downloaded += chunk_length as u64;
                let _ = on_event.send(UpdateDownloadEvent::Progress { downloaded, total });
            },
            || {
                let _ = on_event.send(UpdateDownloadEvent::Verifying);
            },
        )
        .await;
    match result {
        Ok(bytes) => {
            let size_bytes = bytes.len() as u64;
            let version = update.version.clone();
            *updates.lock()? = UpdatePhase::Downloaded { update, bytes };
            Ok(UpdateDownloadResult {
                version,
                size_bytes,
            })
        }
        Err(error) => {
            *updates.lock()? = UpdatePhase::Available(update);
            Err(update_error("Could not download the update", error))
        }
    }
}

#[tauri::command]
pub fn install_update(
    _app: AppHandle,
    state: State<'_, AppState>,
    updates: State<'_, UpdateState>,
) -> AppResult<()> {
    let (update, bytes) = {
        let mut phase = updates.lock()?;
        let current = std::mem::replace(&mut *phase, UpdatePhase::Installing);
        match current {
            UpdatePhase::Downloaded { update, bytes } => (update, bytes),
            other => {
                *phase = other;
                return Err(AppError::Update(
                    "Download the update before installing it.".to_owned(),
                ));
            }
        }
    };
    if let Err(error) = create_pre_update_snapshot(&state) {
        *updates.lock()? = UpdatePhase::Downloaded { update, bytes };
        return Err(AppError::Update(format!(
            "Could not save a pre-update backup, so the update was not installed: {error}"
        )));
    }
    match update.install(&bytes) {
        Ok(()) => {
            #[cfg(windows)]
            {
                Ok(())
            }
            #[cfg(not(windows))]
            {
                _app.restart();
            }
        }
        Err(error) => {
            *updates.lock()? = UpdatePhase::Downloaded { update, bytes };
            Err(update_error("Could not install the update", error))
        }
    }
}

#[tauri::command]
pub fn dismiss_update(updates: State<'_, UpdateState>) -> AppResult<()> {
    let mut phase = updates.lock()?;
    if matches!(*phase, UpdatePhase::Downloading | UpdatePhase::Installing) {
        return Err(AppError::Update(
            "The update is still in progress.".to_owned(),
        ));
    }
    *phase = UpdatePhase::Idle;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    use rusqlite::Connection;

    use crate::state::AppState;

    fn fixture_path(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join(name)
    }

    fn temp_dir(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "stickydev-update-{label}-{}-{nanos}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn download_events_serialize_with_a_stable_shape() {
        assert_eq!(
            serde_json::to_string(&UpdateDownloadEvent::Started).expect("started"),
            r#"{"event":"started"}"#
        );
        assert_eq!(
            serde_json::to_string(&UpdateDownloadEvent::Progress {
                downloaded: 512,
                total: Some(1024),
            })
            .expect("progress"),
            r#"{"event":"progress","data":{"downloaded":512,"total":1024}}"#
        );
        assert_eq!(
            serde_json::to_string(&UpdateDownloadEvent::Verifying).expect("verifying"),
            r#"{"event":"verifying"}"#
        );
    }

    #[test]
    fn update_state_reports_its_version_and_configuration() {
        let state = UpdateState::new(true, "0.2.0".to_owned());
        assert!(state.configured);
        assert_eq!(state.current_version, "0.2.0");
    }

    #[test]
    fn pre_update_snapshot_keeps_workspace_data_before_a_schema_migration() {
        let dir = temp_dir("backup-before-migration");
        let db_path = dir.join("stickydev.db");
        fs::copy(fixture_path("v3.db"), &db_path).expect("copy fixture");

        let conn = db::open(&db_path).expect("open current schema");
        let state = AppState::new(conn, dir.clone());
        let snapshot = create_pre_update_snapshot(&state).expect("pre-update snapshot");
        assert!(snapshot.is_file(), "snapshot should exist");
        let name = snapshot
            .file_name()
            .expect("snapshot name")
            .to_string_lossy()
            .into_owned();
        assert!(
            name.starts_with(&format!("pre-update-v{}-", db::latest_version())),
            "unexpected snapshot name: {name}"
        );
        let saved = Connection::open(&snapshot).expect("open snapshot");
        let projects: i64 = saved
            .query_row("SELECT COUNT(*) FROM projects", [], |row| row.get(0))
            .expect("project count");
        let notes: i64 = saved
            .query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))
            .expect("note count");
        assert_eq!((projects, notes), (3, 5));
        drop(saved);
        drop(state);

        let migrations = [
            (1, include_str!("../migrations/0001_init.sql")),
            (2, include_str!("../migrations/0002_titles.sql")),
            (3, include_str!("../migrations/0003_soft_delete.sql")),
            (4, include_str!("../migrations/0004_command_runs_env.sql")),
            (5, include_str!("../migrations/0005_organize_capture.sql")),
            (
                6,
                include_str!("../migrations/0006_cross_platform_shells.sql"),
            ),
            (7, include_str!("../migrations/0007_note_body.sql")),
            (8, include_str!("../migrations/0008_note_content_html.sql")),
            (9, include_str!("../migrations/0009_sticky_visibility.sql")),
            (10, include_str!("../migrations/0010_command_groups.sql")),
            (11, include_str!("../migrations/0011_app_commands.sql")),
            (
                12,
                include_str!("../migrations/0012_repair_app_command_constraints.sql"),
            ),
            (13, "CREATE TABLE update_marker (id INTEGER PRIMARY KEY);"),
        ];
        let upgraded = db::open_with_migrations(&db_path, &migrations).expect("upgrade");
        let version: i64 = upgraded
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("user_version");
        assert_eq!(version, 13);
        let projects_after: i64 = upgraded
            .query_row("SELECT COUNT(*) FROM projects", [], |row| row.get(0))
            .expect("project count");
        let notes_after: i64 = upgraded
            .query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))
            .expect("note count");
        assert_eq!((projects_after, notes_after), (3, 5));
        let marker: i64 = upgraded
            .query_row("SELECT COUNT(*) FROM update_marker", [], |row| row.get(0))
            .expect("marker table");
        assert_eq!(marker, 0);

        let names: Vec<String> = fs::read_dir(state_backups(&dir))
            .expect("backups dir")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert!(
            names
                .iter()
                .any(|item| item.starts_with(&format!("pre-update-v{}-", db::latest_version()))),
            "pre-update snapshot should remain in {names:?}"
        );
        assert!(
            names
                .iter()
                .any(|item| item.starts_with("pre-migration-v3-")),
            "startup migration should also save its snapshot in {names:?}"
        );
    }

    fn state_backups(dir: &Path) -> PathBuf {
        dir.join("backups")
    }
}
