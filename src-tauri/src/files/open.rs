use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::error::{AppError, AppResult};
use crate::state::AppState;

fn blocked_link() -> AppError {
    AppError::Validation("Blocked link. Only http, https, and mailto links can open.".to_owned())
}

pub(crate) fn validate_external_url(input: &str) -> AppResult<Url> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 4096 {
        return Err(blocked_link());
    }
    let parsed = Url::parse(trimmed).map_err(|_| blocked_link())?;
    match parsed.scheme() {
        "http" | "https" if parsed.host_str().is_some() => Ok(parsed),
        "mailto" if !parsed.path().is_empty() => Ok(parsed),
        _ => Err(blocked_link()),
    }
}

#[tauri::command]
pub fn open_external_link(app: AppHandle, url: String) -> AppResult<()> {
    let parsed = validate_external_url(&url)?;
    app.opener()
        .open_url(parsed.as_str().to_owned(), None::<&str>)
        .map_err(|error| AppError::OpenLink(error.to_string()))
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    let dir = state.data_dir().to_path_buf();
    std::fs::create_dir_all(&dir)?;
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| AppError::OpenFile(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_http_https_and_mailto() {
        for url in [
            "https://example.com/docs?q=1#top",
            "http://localhost:3000/path",
            "mailto:dev@example.com",
        ] {
            assert!(
                validate_external_url(url).is_ok(),
                "{url} should be allowed"
            );
        }
    }

    #[test]
    fn blocks_every_other_scheme() {
        for url in [
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "vbscript:msgbox(1)",
            "ms-settings:privacy",
            "tel:+15551234567",
            "mailto:",
            "https://",
            "/relative/path",
            "\\\\server\\share\\file.txt",
            "",
        ] {
            assert!(
                validate_external_url(url).is_err(),
                "{url} should be blocked"
            );
        }
    }
}
