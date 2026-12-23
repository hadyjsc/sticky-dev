use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::Response;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::db::attachments::{self as attachments_db, NewAttachment};
use crate::db::commands::emit_workspace_changed;
use crate::db::notes;
use crate::error::{AppError, AppResult};
use crate::models::Attachment;
use crate::state::AppState;

use super::detect::detect_file;

const MAX_COPY_BYTES: u64 = 100 * 1024 * 1024;
const MAX_PREVIEW_BYTES: u64 = 100 * 1024 * 1024;
const MAX_TEXT_PREVIEW_BYTES: u64 = 5 * 1024 * 1024;
const DETECTION_BYTES: usize = 32 * 1024;

fn read_header(path: &Path) -> AppResult<Vec<u8>> {
    let file = File::open(path)?;
    let mut buffer = vec![0u8; DETECTION_BYTES];
    let mut reader = file.take(DETECTION_BYTES as u64);
    let read = reader.read(&mut buffer)?;
    buffer.truncate(read);
    Ok(buffer)
}

fn absolute_source(source_path: &str) -> AppResult<(PathBuf, u64, String)> {
    let trimmed = source_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("Choose a file to attach.".to_owned()));
    }
    let absolute = std::path::absolute(trimmed)?;
    let metadata = std::fs::metadata(&absolute).map_err(|_| {
        AppError::Validation("The selected file could not be found or read.".to_owned())
    })?;
    if !metadata.is_file() {
        return Err(AppError::Validation("Choose a file to attach.".to_owned()));
    }
    let name = absolute
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "file".to_owned());
    Ok((absolute, metadata.len(), name))
}

fn size_as_i64(size: u64) -> AppResult<i64> {
    i64::try_from(size)
        .map_err(|_| AppError::Validation("This file is too large to attach.".to_owned()))
}

fn sanitized_name(original_name: &str) -> String {
    let cleaned: String = original_name
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_start_matches('.').trim_matches(' ');
    if trimmed.is_empty() {
        "file".to_owned()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub(crate) fn unique_stored_path(
    attachments_dir: &Path,
    original_name: &str,
) -> AppResult<PathBuf> {
    std::fs::create_dir_all(attachments_dir)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let safe_name = sanitized_name(original_name);
    let mut candidate = attachments_dir.join(format!("{stamp}-{safe_name}"));
    let mut counter = 1u32;
    while candidate.exists() {
        candidate = attachments_dir.join(format!("{stamp}-{counter}-{safe_name}"));
        counter = counter.saturating_add(1);
    }
    Ok(candidate)
}

fn resolve_existing_path(attachment: &Attachment) -> AppResult<PathBuf> {
    let raw = if attachment.mode == "copy" {
        attachment.stored_path.as_deref().unwrap_or("")
    } else {
        attachment.source_path.as_str()
    };
    let path = PathBuf::from(raw);
    if raw.trim().is_empty() || !path.is_file() {
        return Err(AppError::NotFound(format!(
            "The file for \"{}\" is missing. It may have been moved or deleted.",
            attachment.original_name
        )));
    }
    Ok(path)
}

pub fn cleanup_managed_files(attachments_dir: &Path, paths: &[String]) {
    let Ok(canonical_dir) = std::fs::canonicalize(attachments_dir) else {
        return;
    };
    for raw in paths {
        let path = PathBuf::from(raw);
        let Some(parent) = path.parent() else {
            continue;
        };
        let Ok(canonical_parent) = std::fs::canonicalize(parent) else {
            continue;
        };
        if canonical_parent != canonical_dir {
            continue;
        }
        if let Err(error) = std::fs::remove_file(&path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!(
                    "Could not delete stored attachment {}: {error}",
                    path.display()
                );
            }
        }
    }
}

#[tauri::command]
pub fn add_attachment_copy(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    source_path: String,
) -> AppResult<Attachment> {
    {
        let conn = state.conn()?;
        notes::get(&conn, note_id)?;
    }
    let (absolute, size, original_name) = absolute_source(&source_path)?;
    if size > MAX_COPY_BYTES {
        return Err(AppError::Validation(
            "Files larger than 100 MB cannot be copied into StickyDev. Use Link file instead."
                .to_owned(),
        ));
    }
    let header = read_header(&absolute)?;
    let detected = detect_file(&absolute, &header);

    let attachments_dir = state.attachments_dir();
    let stored_path = unique_stored_path(&attachments_dir, &original_name)?;
    std::fs::copy(&absolute, &stored_path)?;

    let source_string = absolute.to_string_lossy().into_owned();
    let stored_string = stored_path.to_string_lossy().into_owned();
    let conn = state.conn()?;
    let created = attachments_db::create(
        &conn,
        NewAttachment {
            note_id,
            mode: "copy",
            source_path: &source_string,
            stored_path: Some(&stored_string),
            original_name: &original_name,
            mime_type: &detected.mime_type,
            kind: detected.kind,
            size_bytes: size_as_i64(size)?,
        },
    );
    if created.is_err() {
        cleanup_managed_files(&attachments_dir, &[stored_string]);
    }
    if created.is_ok() {
        emit_workspace_changed(&app, &window, "attachments", Some(note_id));
    }
    created
}

#[tauri::command]
pub fn add_attachment_link(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    note_id: i64,
    source_path: String,
) -> AppResult<Attachment> {
    {
        let conn = state.conn()?;
        notes::get(&conn, note_id)?;
    }
    let (absolute, size, original_name) = absolute_source(&source_path)?;
    let header = read_header(&absolute)?;
    let detected = detect_file(&absolute, &header);
    let source_string = absolute.to_string_lossy().into_owned();

    let conn = state.conn()?;
    let created = attachments_db::create(
        &conn,
        NewAttachment {
            note_id,
            mode: "link",
            source_path: &source_string,
            stored_path: None,
            original_name: &original_name,
            mime_type: &detected.mime_type,
            kind: detected.kind,
            size_bytes: size_as_i64(size)?,
        },
    );
    if created.is_ok() {
        emit_workspace_changed(&app, &window, "attachments", Some(note_id));
    }
    created
}

#[tauri::command]
pub fn rename_attachment(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    name: String,
) -> AppResult<Attachment> {
    let conn = state.conn()?;
    let renamed = attachments_db::rename(&conn, id, &name)?;
    drop(conn);
    emit_workspace_changed(&app, &window, "attachments", Some(renamed.note_id));
    Ok(renamed)
}

#[tauri::command]
pub fn update_attachment_visibility(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    show_on_sticky: bool,
) -> AppResult<Attachment> {
    let conn = state.conn()?;
    let updated = attachments_db::set_visibility(&conn, id, show_on_sticky)?;
    drop(conn);
    emit_workspace_changed(&app, &window, "attachments", Some(updated.note_id));
    Ok(updated)
}

#[tauri::command]
pub fn relink_attachment(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    source_path: String,
) -> AppResult<Attachment> {
    let existing = {
        let conn = state.conn()?;
        attachments_db::get(&conn, id)?
    };
    if existing.mode != "link" {
        return Err(AppError::Validation(
            "Only linked files can be relinked.".to_owned(),
        ));
    }
    let (absolute, size, _) = absolute_source(&source_path)?;
    let header = read_header(&absolute)?;
    let detected = detect_file(&absolute, &header);
    let source_string = absolute.to_string_lossy().into_owned();
    let conn = state.conn()?;
    let updated = attachments_db::update_link(
        &conn,
        id,
        &source_string,
        &detected.mime_type,
        detected.kind,
        size_as_i64(size)?,
    )?;
    drop(conn);
    emit_workspace_changed(&app, &window, "attachments", Some(updated.note_id));
    Ok(updated)
}

#[tauri::command]
pub fn delete_attachment(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<Attachment> {
    let conn = state.conn()?;
    let deleted = attachments_db::delete(&conn, id)?;
    drop(conn);
    if deleted.mode == "copy" {
        if let Some(stored) = deleted.stored_path.as_deref() {
            cleanup_managed_files(&state.attachments_dir(), &[stored.to_owned()]);
        }
    }
    emit_workspace_changed(&app, &window, "attachments", Some(deleted.note_id));
    Ok(deleted)
}

#[tauri::command]
pub fn read_attachment_bytes(state: State<'_, AppState>, id: i64) -> AppResult<Response> {
    let attachment = {
        let conn = state.conn()?;
        attachments_db::get(&conn, id)?
    };
    let path = resolve_existing_path(&attachment)?;
    let metadata = std::fs::metadata(&path)?;
    if metadata.len() > MAX_PREVIEW_BYTES {
        return Err(AppError::Validation(
            "This file is too large to preview in StickyDev. Open it with the default app."
                .to_owned(),
        ));
    }
    let bytes = std::fs::read(&path)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn read_attachment_text(state: State<'_, AppState>, id: i64) -> AppResult<String> {
    let attachment = {
        let conn = state.conn()?;
        attachments_db::get(&conn, id)?
    };
    let path = resolve_existing_path(&attachment)?;
    let metadata = std::fs::metadata(&path)?;
    if metadata.len() > MAX_TEXT_PREVIEW_BYTES {
        return Err(AppError::Validation(
            "This text file is larger than 5 MB, so it cannot be previewed here. Open it with the default app."
                .to_owned(),
        ));
    }
    let bytes = std::fs::read(&path)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub fn open_attachment_default(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i64,
) -> AppResult<()> {
    let attachment = {
        let conn = state.conn()?;
        attachments_db::get(&conn, id)?
    };
    let path = resolve_existing_path(&attachment)?;
    app.opener()
        .open_path(path.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| AppError::OpenFile(error.to_string()))
}
