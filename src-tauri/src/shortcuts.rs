use std::str::FromStr;

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::error::{AppError, AppResult};

pub const GLOBAL_SHORTCUT: &str = "CommandOrControl+Alt+N";

pub fn sync(app: &AppHandle, enabled: bool) -> AppResult<()> {
    let shortcut = Shortcut::from_str(GLOBAL_SHORTCUT)
        .map_err(|error| AppError::Validation(format!("Global shortcut is not valid: {error}")))?;
    let manager = app.global_shortcut();
    if enabled {
        if !manager.is_registered(shortcut) {
            manager.register(shortcut).map_err(|error| {
                AppError::Validation(format!(
                    "Could not register the global shortcut {GLOBAL_SHORTCUT}. Another app may already use it: {error}"
                ))
            })?;
        }
    } else if manager.is_registered(shortcut) {
        manager.unregister(shortcut).map_err(|error| {
            AppError::Validation(format!("Could not unregister the global shortcut: {error}"))
        })?;
    }
    Ok(())
}
