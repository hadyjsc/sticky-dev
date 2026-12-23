use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::db::shell_commands::SHELLS;
use crate::error::{AppError, AppResult};

pub const SETTINGS_FILE: &str = "settings.json";
pub const DEFAULT_TERMINAL_FONT_SIZE: u32 = 12;
pub const MIN_TERMINAL_FONT_SIZE: u32 = 9;
pub const MAX_TERMINAL_FONT_SIZE: u32 = 24;
pub const DEFAULT_TERMINAL_SCROLLBACK: u32 = 5000;
pub const MIN_TERMINAL_SCROLLBACK: u32 = 500;
pub const MAX_TERMINAL_SCROLLBACK: u32 = 50000;
pub const MAX_WORKING_FOLDER_CHARS: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub terminal_font_size: u32,
    pub terminal_scrollback: u32,
    pub default_shell: String,
    pub default_working_folder: String,
    pub sticky_always_on_top: bool,
    pub global_shortcut_enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            terminal_font_size: DEFAULT_TERMINAL_FONT_SIZE,
            terminal_scrollback: DEFAULT_TERMINAL_SCROLLBACK,
            default_shell: crate::shell::default_shell().to_owned(),
            default_working_folder: String::new(),
            sticky_always_on_top: true,
            global_shortcut_enabled: false,
        }
    }
}

impl Settings {
    pub fn validate(mut self) -> AppResult<Self> {
        if !(MIN_TERMINAL_FONT_SIZE..=MAX_TERMINAL_FONT_SIZE).contains(&self.terminal_font_size) {
            return Err(AppError::Validation(format!(
                "Terminal font size must be between {MIN_TERMINAL_FONT_SIZE} and {MAX_TERMINAL_FONT_SIZE} points."
            )));
        }
        if !(MIN_TERMINAL_SCROLLBACK..=MAX_TERMINAL_SCROLLBACK).contains(&self.terminal_scrollback)
        {
            return Err(AppError::Validation(format!(
                "Terminal scrollback must be between {MIN_TERMINAL_SCROLLBACK} and {MAX_TERMINAL_SCROLLBACK} lines."
            )));
        }
        let shell = self.default_shell.trim();
        if !SHELLS.contains(&shell) {
            return Err(AppError::Validation(
                "Default shell must be one of: powershell, cmd, wsl, bash, zsh.".to_owned(),
            ));
        }
        self.default_shell = shell.to_owned();
        let folder = self.default_working_folder.trim();
        if folder.chars().count() > MAX_WORKING_FOLDER_CHARS {
            return Err(AppError::Validation(format!(
                "Default working folder is too long (maximum {MAX_WORKING_FOLDER_CHARS} characters)."
            )));
        }
        self.default_working_folder = folder.to_owned();
        Ok(self)
    }
}

pub fn settings_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SETTINGS_FILE)
}

pub fn load(data_dir: &Path) -> Settings {
    let Ok(text) = fs::read_to_string(settings_path(data_dir)) else {
        return Settings::default();
    };
    serde_json::from_str::<Settings>(&text)
        .ok()
        .and_then(|settings| settings.validate().ok())
        .unwrap_or_default()
}

pub fn save(data_dir: &Path, settings: &Settings) -> AppResult<()> {
    fs::create_dir_all(data_dir)?;
    let target = settings_path(data_dir);
    let mut temp_name = target.as_os_str().to_owned();
    temp_name.push(".tmp");
    let temp_path = PathBuf::from(temp_name);
    let body = serde_json::to_vec_pretty(settings)
        .map_err(|error| AppError::Data(format!("Could not encode settings: {error}")))?;
    {
        let mut file = File::create(&temp_path)?;
        file.write_all(&body)?;
        file.sync_all()?;
    }
    if let Err(error) = fs::rename(&temp_path, &target) {
        let _ = fs::remove_file(&temp_path);
        return Err(error.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "stickydev-settings-{label}-{}-{nanos}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn defaults_match_the_documented_values() {
        let settings = Settings::default();
        assert_eq!(settings.terminal_font_size, 12);
        assert_eq!(settings.terminal_scrollback, 5000);
        assert_eq!(settings.default_shell, crate::shell::default_shell());
        assert_eq!(settings.default_working_folder, "");
        assert!(settings.sticky_always_on_top);
        assert!(!settings.global_shortcut_enabled);
    }

    #[test]
    fn validation_rejects_out_of_range_values_and_trims_text() {
        let valid = Settings {
            terminal_font_size: 16,
            terminal_scrollback: 20000,
            default_shell: "wsl".to_owned(),
            default_working_folder: "  C:\\dev  ".to_owned(),
            sticky_always_on_top: false,
            global_shortcut_enabled: true,
        }
        .validate()
        .expect("valid settings");
        assert_eq!(valid.default_working_folder, "C:\\dev");
        assert!(valid.global_shortcut_enabled);

        for size in [MIN_TERMINAL_FONT_SIZE - 1, MAX_TERMINAL_FONT_SIZE + 1] {
            let settings = Settings {
                terminal_font_size: size,
                ..Settings::default()
            };
            assert!(settings.validate().is_err(), "font size {size}");
        }
        for scrollback in [MIN_TERMINAL_SCROLLBACK - 1, MAX_TERMINAL_SCROLLBACK + 1] {
            let settings = Settings {
                terminal_scrollback: scrollback,
                ..Settings::default()
            };
            assert!(settings.validate().is_err(), "scrollback {scrollback}");
        }
        let bad_shell = Settings {
            default_shell: "fish".to_owned(),
            ..Settings::default()
        };
        assert!(bad_shell.validate().is_err());
        for shell in ["powershell", "cmd", "wsl", "bash", "zsh"] {
            let settings = Settings {
                default_shell: format!("  {shell}  "),
                ..Settings::default()
            };
            assert_eq!(
                settings.validate().expect("known shell").default_shell,
                shell
            );
        }
        let long_folder = Settings {
            default_working_folder: "x".repeat(MAX_WORKING_FOLDER_CHARS + 1),
            ..Settings::default()
        };
        assert!(long_folder.validate().is_err());
    }

    #[test]
    fn save_and_load_round_trip_across_state_reloads() {
        let dir = temp_dir("roundtrip");
        let settings = Settings {
            terminal_font_size: 18,
            terminal_scrollback: 12000,
            default_shell: "cmd".to_owned(),
            default_working_folder: "C:\\dev\\project".to_owned(),
            sticky_always_on_top: false,
            global_shortcut_enabled: true,
        }
        .validate()
        .expect("valid");
        save(&dir, &settings).expect("save");
        assert_eq!(load(&dir), settings);
        assert!(!dir.join("settings.json.tmp").exists());
    }

    #[test]
    fn missing_partial_or_corrupt_files_fall_back_to_defaults() {
        let dir = temp_dir("fallback");
        assert_eq!(load(&dir), Settings::default());

        fs::write(settings_path(&dir), "not json").expect("write corrupt");
        assert_eq!(load(&dir), Settings::default());

        fs::write(
            settings_path(&dir),
            r#"{"terminalFontSize": 16, "stickyAlwaysOnTop": false}"#,
        )
        .expect("write partial");
        let partial = load(&dir);
        assert_eq!(partial.terminal_font_size, 16);
        assert!(!partial.sticky_always_on_top);
        assert_eq!(partial.terminal_scrollback, 5000);
        assert_eq!(partial.default_shell, crate::shell::default_shell());

        fs::write(settings_path(&dir), r#"{"terminalFontSize": 99}"#).expect("write invalid");
        assert_eq!(load(&dir), Settings::default());
    }
}
