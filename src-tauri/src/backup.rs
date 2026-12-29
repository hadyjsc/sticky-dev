use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use base64::Engine as _;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::db::{
    self, attachments as attachments_db, clean_required, code_blocks, command_groups, command_runs,
    notes, projects, shell_commands, sticky_windows, templates, todos, validate_color,
    validate_language,
};
use crate::encryption;
use crate::error::{AppError, AppResult};
use crate::files::attachments::unique_stored_path;
use crate::models::{
    Attachment, CodeBlock, Command, CommandGroup, CommandRun, Note, NoteTemplate, Project,
    StickyWindowState, Todo,
};
use crate::shell::normalize_env_vars;
use crate::state::AppState;

pub const SNAPSHOT_KEEP: usize = 5;
pub const BACKUP_FORMAT: &str = "stickydev-backup";
pub const BACKUP_FORMAT_VERSION: u32 = 1;

const MAX_BACKUP_FILE_BYTES: u64 = 600 * 1024 * 1024;
const MAX_STORED_ATTACHMENT_BYTES: u64 = 100 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES: u64 = 400 * 1024 * 1024;
const ATTACHMENT_MODES: [&str; 2] = ["copy", "link"];
const ATTACHMENT_KINDS: [&str; 7] = ["image", "pdf", "markdown", "code", "text", "csv", "other"];
const TODO_STATUSES: [&str; 2] = ["open", "done"];

pub fn backups_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("backups")
}

pub fn create_snapshot(
    conn: &Connection,
    backups_dir: &Path,
    label: &str,
    version: i64,
) -> AppResult<PathBuf> {
    fs::create_dir_all(backups_dir)?;
    let stamp: String = conn.query_row("SELECT strftime('%Y%m%dT%H%M%f', 'now')", [], |row| {
        row.get(0)
    })?;
    let base = format!("{label}-v{version}-{stamp}");
    let mut target = backups_dir.join(format!("{base}.db"));
    let mut counter = 1u32;
    while target.exists() {
        target = backups_dir.join(format!("{base}-{counter}.db"));
        counter += 1;
    }
    let target_string = target.to_string_lossy().into_owned();
    conn.execute("VACUUM INTO ?1", params![target_string])?;
    prune_snapshots(backups_dir, SNAPSHOT_KEEP)?;
    Ok(target)
}

pub fn prune_snapshots(backups_dir: &Path, keep: usize) -> AppResult<Vec<PathBuf>> {
    let entries = match fs::read_dir(backups_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut snapshots: Vec<(SystemTime, String, PathBuf)> = Vec::new();
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("db") {
            continue;
        }
        let metadata = entry.metadata()?;
        if !metadata.is_file() {
            continue;
        }
        let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        snapshots.push((
            modified,
            entry.file_name().to_string_lossy().into_owned(),
            path,
        ));
    }
    snapshots.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    let mut removed = Vec::new();
    if snapshots.len() > keep {
        let drop_count = snapshots.len() - keep;
        for (_, _, path) in snapshots.into_iter().take(drop_count) {
            fs::remove_file(&path)?;
            removed.push(path);
        }
    }
    Ok(removed)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub format: String,
    pub format_version: u32,
    pub schema_version: u32,
    pub app_version: String,
    pub exported_at: String,
    pub data: BackupData,
    pub files: Vec<BackupAttachmentFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupData {
    pub projects: Vec<Project>,
    pub notes: Vec<Note>,
    pub todos: Vec<Todo>,
    pub code_blocks: Vec<CodeBlock>,
    pub attachments: Vec<Attachment>,
    pub commands: Vec<Command>,
    #[serde(default)]
    pub command_groups: Vec<CommandGroup>,
    #[serde(default)]
    pub command_runs: Vec<CommandRun>,
    #[serde(default)]
    pub templates: Vec<NoteTemplate>,
    #[serde(default)]
    pub sticky_windows: Vec<StickyWindowState>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupAttachmentFile {
    pub attachment_id: i64,
    pub name: String,
    pub size_bytes: i64,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub schema_version: u32,
    pub app_version: String,
    pub exported_at: String,
    pub projects: usize,
    pub notes: usize,
    pub todos: usize,
    pub code_blocks: usize,
    pub attachments: usize,
    pub attachment_files: usize,
    pub commands: usize,
    pub command_groups: usize,
    pub command_runs: usize,
}

fn summarize(backup: &BackupFile) -> BackupSummary {
    BackupSummary {
        schema_version: backup.schema_version,
        app_version: backup.app_version.clone(),
        exported_at: backup.exported_at.clone(),
        projects: backup.data.projects.len(),
        notes: backup.data.notes.len(),
        todos: backup.data.todos.len(),
        code_blocks: backup.data.code_blocks.len(),
        attachments: backup.data.attachments.len(),
        attachment_files: backup.files.len(),
        commands: backup.data.commands.len(),
        command_groups: backup.data.command_groups.len(),
        command_runs: backup.data.command_runs.len(),
    }
}

#[cfg(test)]
pub fn export_to_path(
    conn: &Connection,
    attachments_dir: &Path,
    target: &Path,
) -> AppResult<BackupSummary> {
    export_to_path_with_passphrase(conn, attachments_dir, target, None)
}

pub fn export_to_path_with_passphrase(
    conn: &Connection,
    attachments_dir: &Path,
    target: &Path,
    passphrase: Option<&str>,
) -> AppResult<BackupSummary> {
    let passphrase = passphrase.filter(|value| !value.is_empty());
    if let Some(value) = passphrase {
        encryption::validate_passphrase(value)?;
    }
    let backup = collect_backup(conn, attachments_dir)?;
    let summary = summarize(&backup);
    let plain = serde_json::to_vec(&backup)
        .map_err(|error| AppError::Data(format!("Could not write the backup file: {error}")))?;
    let bytes = match passphrase {
        Some(value) => encryption::encrypt(&plain, value)?,
        None => plain,
    };
    write_atomic(target, &bytes)?;
    Ok(summary)
}

fn write_atomic(target: &Path, bytes: &[u8]) -> AppResult<()> {
    if target.exists() && target.is_dir() {
        return Err(AppError::Validation(
            "Choose a file name for the backup, not a folder.".to_owned(),
        ));
    }
    let Some(file_name) = target.file_name().and_then(|value| value.to_str()) else {
        return Err(AppError::Validation(
            "Choose a file name for the backup.".to_owned(),
        ));
    };
    if file_name.trim().is_empty() {
        return Err(AppError::Validation(
            "Choose a file name for the backup.".to_owned(),
        ));
    }
    if let Some(parent) = target
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        if !parent.is_dir() {
            return Err(AppError::Validation(
                "The folder for the backup does not exist.".to_owned(),
            ));
        }
    }
    let mut temp_name = target.as_os_str().to_os_string();
    temp_name.push(".tmp");
    let temp = PathBuf::from(temp_name);
    let _ = fs::remove_file(&temp);
    let write_result = (|| -> AppResult<()> {
        let mut file = File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp);
        return Err(error);
    }
    if let Err(error) = fs::rename(&temp, target) {
        let _ = fs::remove_file(&temp);
        return Err(AppError::Data(format!(
            "Could not finish writing the backup file: {error}"
        )));
    }
    Ok(())
}

fn collect_backup(conn: &Connection, attachments_dir: &Path) -> AppResult<BackupFile> {
    let exported_at: String =
        conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
            row.get(0)
        })?;
    let projects = projects::list_all(conn)?;
    let notes = notes::list_all(conn)?;
    let todos = todos::list_all(conn)?;
    let code_blocks = code_blocks::list_all(conn)?;
    let mut attachments = attachments_db::list_all(conn)?;
    let commands = shell_commands::list_all(conn)?;
    let command_groups = command_groups::list_all(conn)?;
    let runs = command_runs::list_all(conn)?;
    let user_templates = templates::list_user(conn)?;
    let windows = sticky_windows::list_all(conn)?;

    let canonical_dir = if attachments_dir.is_dir() {
        Some(fs::canonicalize(attachments_dir)?)
    } else {
        None
    };
    let mut files = Vec::new();
    let mut total_bytes: u64 = 0;
    for attachment in attachments.iter_mut() {
        if attachment.mode != "copy" {
            continue;
        }
        let stored = attachment.stored_path.as_deref().unwrap_or("").trim();
        let stored_path = PathBuf::from(stored);
        if stored.is_empty() || !stored_path.is_file() {
            return Err(AppError::Validation(format!(
                "The stored file for attachment \"{}\" is missing, so the backup cannot include it. Remove that attachment first.",
                attachment.original_name
            )));
        }
        let expected_dir = canonical_dir.as_ref().ok_or_else(|| {
            AppError::Validation(format!(
                "The StickyDev attachments folder is missing, so attachment \"{}\" cannot be included in the backup.",
                attachment.original_name
            ))
        })?;
        let Some(parent) = stored_path.parent() else {
            return Err(outside_storage(&attachment.original_name));
        };
        let canonical_parent =
            fs::canonicalize(parent).map_err(|_| outside_storage(&attachment.original_name))?;
        if &canonical_parent != expected_dir {
            return Err(outside_storage(&attachment.original_name));
        }
        let name = stored_path
            .file_name()
            .and_then(|value| value.to_str())
            .map(str::trim)
            .unwrap_or("")
            .to_owned();
        if name.is_empty() {
            return Err(outside_storage(&attachment.original_name));
        }
        let metadata = fs::metadata(&stored_path)?;
        let declared = metadata.len();
        if declared > MAX_STORED_ATTACHMENT_BYTES {
            return Err(AppError::Validation(format!(
                "Attachment \"{}\" is larger than 100 MB and cannot be stored in a backup.",
                attachment.original_name
            )));
        }
        let bytes = fs::read(&stored_path)?;
        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
        if total_bytes > MAX_TOTAL_ATTACHMENT_BYTES {
            return Err(AppError::Validation(
                "The attached files total more than 400 MB, which is more than a backup can hold."
                    .to_owned(),
            ));
        }
        let size_bytes = i64::try_from(bytes.len())
            .map_err(|_| AppError::Data("Attachment is too large to record.".to_owned()))?;
        attachment.size_bytes = size_bytes;
        attachment.stored_path = None;
        files.push(BackupAttachmentFile {
            attachment_id: attachment.id,
            name,
            size_bytes,
            data_base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
        });
    }

    let schema_version = u32::try_from(db::latest_version())
        .map_err(|_| AppError::Data("Unsupported schema version.".to_owned()))?;
    Ok(BackupFile {
        format: BACKUP_FORMAT.to_owned(),
        format_version: BACKUP_FORMAT_VERSION,
        schema_version,
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        exported_at,
        data: BackupData {
            projects,
            notes,
            todos,
            code_blocks,
            attachments,
            commands,
            command_groups,
            command_runs: runs,
            templates: user_templates,
            sticky_windows: windows,
        },
        files,
    })
}

fn outside_storage(name: &str) -> AppError {
    AppError::Validation(format!(
        "The stored file for attachment \"{name}\" is not inside StickyDev storage, so it cannot be included in the backup."
    ))
}

fn read_backup_bytes(path: &Path) -> AppResult<Vec<u8>> {
    let metadata = fs::metadata(path)
        .map_err(|_| AppError::Validation("Choose a backup file to import.".to_owned()))?;
    if !metadata.is_file() {
        return Err(AppError::Validation(
            "Choose a backup file to import.".to_owned(),
        ));
    }
    if metadata.len() > MAX_BACKUP_FILE_BYTES {
        return Err(AppError::Validation(
            "This backup file is larger than 600 MB and cannot be imported.".to_owned(),
        ));
    }
    Ok(fs::read(path)?)
}

pub fn path_is_encrypted(path: &Path) -> AppResult<bool> {
    let metadata = fs::metadata(path)
        .map_err(|_| AppError::Validation("Choose a backup file to import.".to_owned()))?;
    if !metadata.is_file() {
        return Err(AppError::Validation(
            "Choose a backup file to import.".to_owned(),
        ));
    }
    let mut file = File::open(path)?;
    let mut head = [0u8; 64];
    let mut read = 0usize;
    while read < head.len() {
        match file.read(&mut head[read..]) {
            Ok(0) => break,
            Ok(count) => read += count,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(encryption::is_encrypted(&head[..read]))
}

fn decode_backup_bytes(bytes: &[u8], passphrase: Option<&str>) -> AppResult<Vec<u8>> {
    if !encryption::is_encrypted(bytes) {
        return Ok(bytes.to_vec());
    }
    let Some(passphrase) = passphrase.filter(|value| !value.is_empty()) else {
        return Err(AppError::Validation(
            "This backup is encrypted. Enter its passphrase to continue.".to_owned(),
        ));
    };
    encryption::decrypt(bytes, passphrase)
}

#[cfg(test)]
pub fn inspect_path(path: &Path) -> AppResult<BackupSummary> {
    inspect_path_with_passphrase(path, None)
}

pub fn inspect_path_with_passphrase(
    path: &Path,
    passphrase: Option<&str>,
) -> AppResult<BackupSummary> {
    let bytes = read_backup_bytes(path)?;
    let bytes = decode_backup_bytes(&bytes, passphrase)?;
    let backup = parse_backup(&bytes)?;
    validate_metadata(&backup)?;
    Ok(summarize(&backup))
}

fn parse_backup(bytes: &[u8]) -> AppResult<BackupFile> {
    if bytes.len() as u64 > MAX_BACKUP_FILE_BYTES {
        return Err(AppError::Validation(
            "This backup file is larger than 600 MB and cannot be imported.".to_owned(),
        ));
    }
    let backup: BackupFile = serde_json::from_slice(bytes).map_err(|error| {
        AppError::Validation(format!(
            "This is not a valid StickyDev backup file: {error}"
        ))
    })?;
    if backup.format != BACKUP_FORMAT {
        return Err(AppError::Validation(
            "This file is not a StickyDev backup.".to_owned(),
        ));
    }
    if backup.format_version != BACKUP_FORMAT_VERSION {
        return Err(AppError::Validation(format!(
            "This backup uses format version {}, but this version of StickyDev reads format version {BACKUP_FORMAT_VERSION}.",
            backup.format_version
        )));
    }
    let latest = db::latest_version();
    if i64::from(backup.schema_version) > latest {
        return Err(AppError::Validation(format!(
            "This backup was created by a newer version of StickyDev (schema version {}; this version supports up to {latest}). Update StickyDev and try again.",
            backup.schema_version
        )));
    }
    if backup.schema_version == 0 {
        return Err(AppError::Validation(
            "This backup is missing its schema version.".to_owned(),
        ));
    }
    Ok(backup)
}

fn is_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 20
        && bytes.len() <= 40
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[10] == b'T'
        && bytes[13] == b':'
        && bytes[16] == b':'
        && bytes[bytes.len() - 1] == b'Z'
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'-' | b':' | b'T' | b'.' | b'Z'))
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(format!("Invalid backup: {}", message.into()))
}

fn require_text(field: &str, value: &str, max_chars: usize) -> AppResult<()> {
    clean_required(field, value, max_chars).map_err(|error| invalid(error.to_string()))?;
    Ok(())
}

fn check_text(field: &str, value: &str, max_chars: usize) -> AppResult<()> {
    db::check_len(field, value, max_chars).map_err(|error| invalid(error.to_string()))
}

fn require_timestamp(field: &str, value: &str) -> AppResult<()> {
    if is_timestamp(value) {
        Ok(())
    } else {
        Err(invalid(format!("{field} is not a valid timestamp.")))
    }
}

fn validate_metadata(backup: &BackupFile) -> AppResult<()> {
    if !is_timestamp(&backup.exported_at) {
        return Err(invalid("export timestamp is not valid."));
    }
    require_text("App version", &backup.app_version, 40)?;

    let mut project_ids = HashSet::new();
    for project in &backup.data.projects {
        if project.id <= 0 || !project_ids.insert(project.id) {
            return Err(invalid("project ids must be unique positive numbers."));
        }
        require_text("Project name", &project.name, 80)?;
        validate_color(&project.color).map_err(|error| invalid(error.to_string()))?;
        require_timestamp("Project created_at", &project.created_at)?;
        require_timestamp("Project updated_at", &project.updated_at)?;
        if let Some(value) = &project.deleted_at {
            require_timestamp("Project deleted_at", value)?;
        }
    }

    let mut note_ids = HashSet::new();
    for note in &backup.data.notes {
        if note.id <= 0 || !note_ids.insert(note.id) {
            return Err(invalid("note ids must be unique positive numbers."));
        }
        if !project_ids.contains(&note.project_id) {
            return Err(invalid(format!(
                "note {} refers to a project that is not in the backup.",
                note.id
            )));
        }
        check_text("Note title", &note.title, 200)?;
        validate_color(&note.color).map_err(|error| invalid(error.to_string()))?;
        require_timestamp("Note created_at", &note.created_at)?;
        require_timestamp("Note updated_at", &note.updated_at)?;
        if let Some(value) = &note.deleted_at {
            require_timestamp("Note deleted_at", value)?;
        }
        if let Some(value) = &note.archived_at {
            require_timestamp("Note archived_at", value)?;
        }
        check_text("Note content", &note.body_html, 100_000)?;
    }

    let mut todo_ids = HashSet::new();
    for todo in &backup.data.todos {
        if todo.id <= 0 || !todo_ids.insert(todo.id) {
            return Err(invalid("todo ids must be unique positive numbers."));
        }
        if !note_ids.contains(&todo.note_id) {
            return Err(invalid(format!(
                "todo {} refers to a note that is not in the backup.",
                todo.id
            )));
        }
        require_text("Todo title", &todo.title, 300)?;
        check_text("Todo description", &todo.body_markdown, 100_000)?;
        if !TODO_STATUSES.contains(&todo.status.as_str()) {
            return Err(invalid(format!("todo {} has an unknown status.", todo.id)));
        }
        require_timestamp("Todo created_at", &todo.created_at)?;
        require_timestamp("Todo updated_at", &todo.updated_at)?;
    }

    let mut block_ids = HashSet::new();
    for block in &backup.data.code_blocks {
        if block.id <= 0 || !block_ids.insert(block.id) {
            return Err(invalid("code block ids must be unique positive numbers."));
        }
        if !note_ids.contains(&block.note_id) {
            return Err(invalid(format!(
                "code block {} refers to a note that is not in the backup.",
                block.id
            )));
        }
        check_text("Code title", &block.title, 120)?;
        validate_language(&block.language).map_err(|error| invalid(error.to_string()))?;
        check_text("Code snippet", &block.code, 200_000)?;
        require_timestamp("Code block created_at", &block.created_at)?;
        require_timestamp("Code block updated_at", &block.updated_at)?;
    }

    let mut attachment_by_id: HashMap<i64, &Attachment> = HashMap::new();
    for attachment in &backup.data.attachments {
        if attachment.id <= 0 || attachment_by_id.insert(attachment.id, attachment).is_some() {
            return Err(invalid("attachment ids must be unique positive numbers."));
        }
        if !note_ids.contains(&attachment.note_id) {
            return Err(invalid(format!(
                "attachment {} refers to a note that is not in the backup.",
                attachment.id
            )));
        }
        if !ATTACHMENT_MODES.contains(&attachment.mode.as_str()) {
            return Err(invalid(format!(
                "attachment {} has an unknown mode.",
                attachment.id
            )));
        }
        if !ATTACHMENT_KINDS.contains(&attachment.kind.as_str()) {
            return Err(invalid(format!(
                "attachment {} has an unknown kind.",
                attachment.id
            )));
        }
        require_text("File name", &attachment.original_name, 255)?;
        require_text("File type", &attachment.mime_type, 120)?;
        require_text("Attachment path", &attachment.source_path, 4096)?;
        if attachment.size_bytes < 0 {
            return Err(invalid(format!(
                "attachment {} has a negative size.",
                attachment.id
            )));
        }
        require_timestamp("Attachment created_at", &attachment.created_at)?;
    }

    let mut file_ids = HashSet::new();
    let mut total_bytes: u64 = 0;
    for file in &backup.files {
        if !file_ids.insert(file.attachment_id) {
            return Err(invalid(format!(
                "attachment {} has more than one stored file.",
                file.attachment_id
            )));
        }
        let Some(attachment) = attachment_by_id.get(&file.attachment_id) else {
            return Err(invalid(format!(
                "stored file refers to unknown attachment {}.",
                file.attachment_id
            )));
        };
        if attachment.mode != "copy" {
            return Err(invalid(format!(
                "linked attachment {} cannot include a stored file.",
                file.attachment_id
            )));
        }
        if file.size_bytes < 0 || file.size_bytes != attachment.size_bytes {
            return Err(invalid(format!(
                "stored file for attachment {} does not match its recorded size.",
                file.attachment_id
            )));
        }
        if file.size_bytes as u64 > MAX_STORED_ATTACHMENT_BYTES {
            return Err(invalid(format!(
                "stored file for attachment {} is larger than 100 MB.",
                file.attachment_id
            )));
        }
        if file.name.trim().is_empty()
            || file.name.len() > 255
            || file.name.contains(['/', '\\'])
            || file.name == "."
            || file.name == ".."
        {
            return Err(invalid(format!(
                "stored file name for attachment {} is not valid.",
                file.attachment_id
            )));
        }
        total_bytes = total_bytes.saturating_add(file.size_bytes as u64);
        if total_bytes > MAX_TOTAL_ATTACHMENT_BYTES {
            return Err(invalid("stored files total more than 400 MB."));
        }
    }
    for attachment in &backup.data.attachments {
        if attachment.mode == "copy" && !file_ids.contains(&attachment.id) {
            return Err(invalid(format!(
                "attachment {} is missing its stored file.",
                attachment.id
            )));
        }
    }

    let mut group_notes: HashMap<i64, i64> = HashMap::new();
    for group in &backup.data.command_groups {
        if group.id <= 0 || group_notes.insert(group.id, group.note_id).is_some() {
            return Err(invalid(
                "command group ids must be unique positive numbers.",
            ));
        }
        if !note_ids.contains(&group.note_id) {
            return Err(invalid(format!(
                "command group {} refers to a note that is not in the backup.",
                group.id
            )));
        }
        require_text("Command group title", &group.title, 120)?;
        require_timestamp("Command group created_at", &group.created_at)?;
        require_timestamp("Command group updated_at", &group.updated_at)?;
    }

    let mut command_ids = HashSet::new();
    for command in &backup.data.commands {
        if command.id <= 0 || !command_ids.insert(command.id) {
            return Err(invalid("command ids must be unique positive numbers."));
        }
        if !note_ids.contains(&command.note_id) {
            return Err(invalid(format!(
                "command {} refers to a note that is not in the backup.",
                command.id
            )));
        }
        if let Some(group_id) = command.group_id {
            match group_notes.get(&group_id) {
                Some(note_id) if *note_id == command.note_id => {}
                Some(_) => {
                    return Err(invalid(format!(
                        "command {} refers to a command group from a different note.",
                        command.id
                    )));
                }
                None => {
                    return Err(invalid(format!(
                        "command {} refers to a command group that is not in the backup.",
                        command.id
                    )));
                }
            }
        }
        if command.group_order < 0 {
            return Err(invalid(format!(
                "command {} has a negative group order.",
                command.id
            )));
        }
        check_text("Command title", &command.title, 120)?;
        if !shell_commands::KINDS.contains(&command.kind.as_str()) {
            return Err(invalid(format!(
                "command {} has an unsupported kind.",
                command.id
            )));
        }
        if command.kind == "app" {
            require_text("Application path", &command.app_path, 1000)?;
            check_text("Application icon", &command.app_icon, 262_144)?;
            if !command.app_icon.trim().is_empty()
                && !command.app_icon.starts_with("data:image/png;base64,")
            {
                return Err(invalid(format!(
                    "command {} has an unsupported application icon.",
                    command.id
                )));
            }
        } else {
            if !shell_commands::SHELLS.contains(&command.shell.as_str()) {
                return Err(invalid(format!(
                    "command {} has an unsupported shell.",
                    command.id
                )));
            }
            check_text("WSL distribution", &command.wsl_distro, 120)?;
            if command.shell == "wsl" && command.wsl_distro.trim().is_empty() {
                return Err(invalid(format!(
                    "command {} is a WSL command without a distribution.",
                    command.id
                )));
            }
            require_text("Working folder", &command.cwd, 1000)?;
            require_text("Command", &command.command_text, 8000)?;
        }
        normalize_env_vars(&command.env_vars).map_err(|error| invalid(error.to_string()))?;
        require_timestamp("Command created_at", &command.created_at)?;
        require_timestamp("Command updated_at", &command.updated_at)?;
    }

    let mut run_ids = HashSet::new();
    for run in &backup.data.command_runs {
        if run.id <= 0 || !run_ids.insert(run.id) {
            return Err(invalid("command run ids must be unique positive numbers."));
        }
        if !note_ids.contains(&run.note_id) {
            return Err(invalid(format!(
                "command run {} refers to a note that is not in the backup.",
                run.id
            )));
        }
        if let Some(command_id) = run.command_id {
            if !command_ids.contains(&command_id) {
                return Err(invalid(format!(
                    "command run {} refers to a command that is not in the backup.",
                    run.id
                )));
            }
        }
        check_text("Command title", &run.title, 120)?;
        if !shell_commands::KINDS.contains(&run.kind.as_str()) {
            return Err(invalid(format!(
                "command run {} has an unsupported kind.",
                run.id
            )));
        }
        if run.kind == "app" {
            require_text("Application path", &run.app_path, 1000)?;
        } else {
            if !shell_commands::SHELLS.contains(&run.shell.as_str()) {
                return Err(invalid(format!(
                    "command run {} has an unsupported shell.",
                    run.id
                )));
            }
            check_text("WSL distribution", &run.wsl_distro, 120)?;
            if run.shell == "wsl" && run.wsl_distro.trim().is_empty() {
                return Err(invalid(format!(
                    "command run {} is a WSL command without a distribution.",
                    run.id
                )));
            }
            require_text("Working folder", &run.cwd, 1000)?;
            require_text("Command", &run.command_text, 8000)?;
        }
        normalize_env_vars(&run.env_vars).map_err(|error| invalid(error.to_string()))?;
        if !command_runs::RUN_MODES.contains(&run.run_mode.as_str()) {
            return Err(invalid(format!(
                "command run {} has an unknown run mode.",
                run.id
            )));
        }
        if !command_runs::RUN_STATUSES.contains(&run.status.as_str()) {
            return Err(invalid(format!(
                "command run {} has an unknown status.",
                run.id
            )));
        }
        require_timestamp("Command run started_at", &run.started_at)?;
        if let Some(ended_at) = &run.ended_at {
            require_timestamp("Command run ended_at", ended_at)?;
        }
    }

    let mut template_ids = HashSet::new();
    for template in &backup.data.templates {
        if template.id <= 0 || !template_ids.insert(template.id) {
            return Err(invalid("template ids must be unique positive numbers."));
        }
        if template.builtin {
            return Err(invalid("built-in templates cannot be imported."));
        }
        require_text("Template name", &template.name, 80)?;
        check_text("Template title", &template.title, 200)?;
        check_text("Note content", &template.body_html, 100_000)?;
        if template.todos.len() > templates::MAX_TEMPLATE_TODOS {
            return Err(invalid(format!(
                "template {} has too many todos.",
                template.id
            )));
        }
        for todo in &template.todos {
            require_text("Template todo", &todo.title, 300)?;
            check_text("Todo description", &todo.body_markdown, 100_000)?;
        }
        if template.code_blocks.len() > templates::MAX_TEMPLATE_CODE_BLOCKS {
            return Err(invalid(format!(
                "template {} has too many code snippets.",
                template.id
            )));
        }
        for block in &template.code_blocks {
            check_text("Code title", &block.title, 120)?;
            validate_language(&block.language).map_err(|error| invalid(error.to_string()))?;
            check_text("Code snippet", &block.code, 200_000)?;
        }
        require_timestamp("Template created_at", &template.created_at)?;
        require_timestamp("Template updated_at", &template.updated_at)?;
    }

    let mut sticky_slots = HashSet::new();
    for window in &backup.data.sticky_windows {
        if !note_ids.contains(&window.note_id) {
            return Err(invalid(format!(
                "sticky window refers to note {} that is not in the backup.",
                window.note_id
            )));
        }
        if !(1..=sticky_windows::MAX_SLOT).contains(&window.slot)
            || !sticky_slots.insert((window.note_id, window.slot))
        {
            return Err(invalid("sticky window slots must be unique and in range."));
        }
        if !(sticky_windows::MIN_WIDTH..=sticky_windows::MAX_WIDTH).contains(&window.width)
            || !(sticky_windows::MIN_HEIGHT..=sticky_windows::MAX_HEIGHT).contains(&window.height)
        {
            return Err(invalid("sticky window size is out of range."));
        }
        for coordinate in [window.x, window.y].into_iter().flatten() {
            if !(-sticky_windows::MAX_COORDINATE..=sticky_windows::MAX_COORDINATE)
                .contains(&coordinate)
            {
                return Err(invalid("sticky window position is out of range."));
            }
        }
    }
    Ok(())
}

fn decode_files(backup: &BackupFile) -> AppResult<Vec<(i64, Vec<u8>)>> {
    let mut decoded = Vec::with_capacity(backup.files.len());
    for file in &backup.files {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(file.data_base64.as_bytes())
            .map_err(|_| {
                invalid(format!(
                    "stored file for attachment {} is not valid base64.",
                    file.attachment_id
                ))
            })?;
        if bytes.len() as i64 != file.size_bytes {
            return Err(invalid(format!(
                "stored file for attachment {} does not match its recorded size.",
                file.attachment_id
            )));
        }
        decoded.push((file.attachment_id, bytes));
    }
    Ok(decoded)
}

fn has_any_rows(conn: &Connection) -> AppResult<bool> {
    let count: i64 = conn.query_row(
        "SELECT (SELECT COUNT(*) FROM projects) + (SELECT COUNT(*) FROM notes)
              + (SELECT COUNT(*) FROM todos) + (SELECT COUNT(*) FROM code_blocks)
              + (SELECT COUNT(*) FROM attachments) + (SELECT COUNT(*) FROM commands)
              + (SELECT COUNT(*) FROM command_groups) + (SELECT COUNT(*) FROM command_runs)
              + (SELECT COUNT(*) FROM sticky_windows)
              + (SELECT COUNT(*) FROM note_templates WHERE builtin = 0)",
        [],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

fn cleanup_files(paths: &[PathBuf]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

#[cfg(test)]
pub fn import_from_path(
    conn: &mut Connection,
    attachments_dir: &Path,
    backups_dir: &Path,
    path: &Path,
) -> AppResult<BackupSummary> {
    import_from_path_with_passphrase(conn, attachments_dir, backups_dir, path, None)
}

pub fn import_from_path_with_passphrase(
    conn: &mut Connection,
    attachments_dir: &Path,
    backups_dir: &Path,
    path: &Path,
    passphrase: Option<&str>,
) -> AppResult<BackupSummary> {
    let bytes = read_backup_bytes(path)?;
    let bytes = decode_backup_bytes(&bytes, passphrase)?;
    import_from_bytes(conn, attachments_dir, backups_dir, &bytes)
}

pub fn import_from_bytes(
    conn: &mut Connection,
    attachments_dir: &Path,
    backups_dir: &Path,
    bytes: &[u8],
) -> AppResult<BackupSummary> {
    let mut backup = parse_backup(bytes)?;
    validate_metadata(&backup)?;
    let mut decoded: HashMap<i64, Vec<u8>> = decode_files(&backup)?.into_iter().collect();
    let summary = summarize(&backup);

    if has_any_rows(conn)? {
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        create_snapshot(conn, backups_dir, "pre-import", version)?;
    }

    fs::create_dir_all(attachments_dir)?;
    let mut created_files: Vec<PathBuf> = Vec::new();
    for attachment in backup.data.attachments.iter_mut() {
        if attachment.mode != "copy" {
            attachment.stored_path = None;
            continue;
        }
        let Some(file_bytes) = decoded.remove(&attachment.id) else {
            cleanup_files(&created_files);
            return Err(invalid(format!(
                "attachment {} is missing its stored file.",
                attachment.id
            )));
        };
        let final_path = match unique_stored_path(attachments_dir, &attachment.original_name) {
            Ok(path) => path,
            Err(error) => {
                cleanup_files(&created_files);
                return Err(error);
            }
        };
        let mut temp_name = final_path.as_os_str().to_os_string();
        temp_name.push(".tmp");
        let temp = PathBuf::from(temp_name);
        let write_result = (|| -> AppResult<()> {
            fs::write(&temp, &file_bytes)?;
            if let Err(error) = fs::rename(&temp, &final_path) {
                let _ = fs::remove_file(&temp);
                return Err(error.into());
            }
            Ok(())
        })();
        if let Err(error) = write_result {
            cleanup_files(&created_files);
            return Err(error);
        }
        created_files.push(final_path.clone());
        attachment.stored_path = Some(final_path.to_string_lossy().into_owned());
    }

    if let Err(error) = replace_all_rows(conn, &backup.data) {
        cleanup_files(&created_files);
        return Err(error);
    }
    Ok(summary)
}

fn replace_all_rows(conn: &mut Connection, data: &BackupData) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute_batch(
        "DELETE FROM sticky_windows;
         DELETE FROM command_runs;
         DELETE FROM commands;
         DELETE FROM command_groups;
         DELETE FROM attachments;
         DELETE FROM code_blocks;
         DELETE FROM todos;
         DELETE FROM notes;
         DELETE FROM projects;
         DELETE FROM note_templates WHERE builtin = 0;",
    )?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO projects (id, name, color, sort_order, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for project in &data.projects {
            stmt.execute(params![
                project.id,
                project.name,
                project.color,
                project.sort_order,
                project.created_at,
                project.updated_at,
                project.deleted_at
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO notes
               (id, project_id, title, color, pinned, sort_order, trusted_for_commands,
                created_at, updated_at, deleted_at, archived_at, body_html)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        )?;
        for note in &data.notes {
            stmt.execute(params![
                note.id,
                note.project_id,
                note.title,
                note.color,
                note.pinned,
                note.sort_order,
                note.trusted_for_commands,
                note.created_at,
                note.updated_at,
                note.deleted_at,
                note.archived_at,
                note.body_html
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO todos
               (id, note_id, title, body_markdown, status, sort_order, created_at, updated_at,
                show_on_sticky)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for todo in &data.todos {
            stmt.execute(params![
                todo.id,
                todo.note_id,
                todo.title,
                todo.body_markdown,
                todo.status,
                todo.sort_order,
                todo.created_at,
                todo.updated_at,
                todo.show_on_sticky
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO code_blocks
               (id, note_id, title, language, code, sort_order, created_at, updated_at,
                show_on_sticky)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for block in &data.code_blocks {
            stmt.execute(params![
                block.id,
                block.note_id,
                block.title,
                block.language,
                block.code,
                block.sort_order,
                block.created_at,
                block.updated_at,
                block.show_on_sticky
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO attachments
               (id, note_id, mode, source_path, stored_path, original_name, mime_type, kind,
                size_bytes, sort_order, created_at, show_on_sticky)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        )?;
        for attachment in &data.attachments {
            stmt.execute(params![
                attachment.id,
                attachment.note_id,
                attachment.mode,
                attachment.source_path,
                attachment.stored_path,
                attachment.original_name,
                attachment.mime_type,
                attachment.kind,
                attachment.size_bytes,
                attachment.sort_order,
                attachment.created_at,
                attachment.show_on_sticky
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO command_groups
               (id, note_id, title, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for group in &data.command_groups {
            stmt.execute(params![
                group.id,
                group.note_id,
                group.title,
                group.sort_order,
                group.created_at,
                group.updated_at
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO commands
               (id, note_id, title, kind, shell, wsl_distro, cwd, command_text, app_path, app_icon,
                env_vars, sort_order, created_at, updated_at, show_on_sticky, group_id, group_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
        )?;
        for command in &data.commands {
            let env_json = shell_commands::encode_env_vars(&command.env_vars)?;
            stmt.execute(params![
                command.id,
                command.note_id,
                command.title,
                command.kind,
                command.shell,
                command.wsl_distro,
                command.cwd,
                command.command_text,
                command.app_path,
                command.app_icon,
                env_json,
                command.sort_order,
                command.created_at,
                command.updated_at,
                command.show_on_sticky,
                command.group_id,
                command.group_order
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO command_runs
               (id, note_id, command_id, title, kind, shell, wsl_distro, cwd, command_text, app_path,
                env_vars, run_mode, status, started_at, ended_at, exit_code)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        )?;
        for run in &data.command_runs {
            let env_json = shell_commands::encode_env_vars(&run.env_vars)?;
            stmt.execute(params![
                run.id,
                run.note_id,
                run.command_id,
                run.title,
                run.kind,
                run.shell,
                run.wsl_distro,
                run.cwd,
                run.command_text,
                run.app_path,
                env_json,
                run.run_mode,
                run.status,
                run.started_at,
                run.ended_at,
                run.exit_code
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO note_templates
               (id, name, title, body_html, todos, code_blocks, builtin, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8)",
        )?;
        for template in &data.templates {
            let todos_json = serde_json::to_string(&template.todos).map_err(|error| {
                AppError::Data(format!("Could not encode template todos: {error}"))
            })?;
            let blocks_json = serde_json::to_string(&template.code_blocks).map_err(|error| {
                AppError::Data(format!("Could not encode template code blocks: {error}"))
            })?;
            stmt.execute(params![
                template.id,
                template.name,
                template.title,
                template.body_html,
                todos_json,
                blocks_json,
                template.created_at,
                template.updated_at
            ])?;
        }
    }
    {
        let mut stmt = tx.prepare(
            "INSERT INTO sticky_windows (note_id, slot, x, y, width, height, pinned)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for window in &data.sticky_windows {
            stmt.execute(params![
                window.note_id,
                window.slot,
                window.x,
                window.y,
                window.width,
                window.height,
                i64::from(window.pinned)
            ])?;
        }
    }
    db::verify_database(&tx)?;
    tx.commit()?;
    Ok(())
}

fn ensure_ready(state: &AppState) -> AppResult<()> {
    match state.startup_error() {
        Some(message) => Err(AppError::Data(message.to_owned())),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn backup_is_encrypted(path: String) -> AppResult<bool> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Choose a backup file to import.".to_owned(),
        ));
    }
    path_is_encrypted(Path::new(trimmed))
}

fn require_export_passphrase(passphrase: Option<String>) -> AppResult<String> {
    match passphrase {
        Some(value) if !value.trim().is_empty() => Ok(value),
        _ => Err(AppError::Validation(
            "Enter a passphrase to encrypt the backup.".to_owned(),
        )),
    }
}

#[tauri::command]
pub fn export_backup(
    state: State<'_, AppState>,
    path: String,
    passphrase: Option<String>,
) -> AppResult<BackupSummary> {
    ensure_ready(&state)?;
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Choose where to save the backup.".to_owned(),
        ));
    }
    let passphrase = require_export_passphrase(passphrase)?;
    let conn = state.conn()?;
    export_to_path_with_passphrase(
        &conn,
        &state.attachments_dir(),
        Path::new(trimmed),
        Some(&passphrase),
    )
}

#[tauri::command]
pub fn inspect_backup(path: String, passphrase: Option<String>) -> AppResult<BackupSummary> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Choose a backup file to import.".to_owned(),
        ));
    }
    inspect_path_with_passphrase(Path::new(trimmed), passphrase.as_deref())
}

#[tauri::command]
pub fn import_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    passphrase: Option<String>,
) -> AppResult<BackupSummary> {
    ensure_ready(&state)?;
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Choose a backup file to import.".to_owned(),
        ));
    }
    let summary = {
        let mut conn = state.conn()?;
        import_from_path_with_passphrase(
            &mut conn,
            &state.attachments_dir(),
            &state.backups_dir(),
            Path::new(trimmed),
            passphrase.as_deref(),
        )?
    };
    crate::terminal::stop_all_silent(&state);
    crate::sticky::close_all(&app);
    crate::quick_capture::close(&app);
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        attachments as attachments_db, code_blocks, command_groups, command_runs, notes,
        open_in_memory, projects, shell_commands, sticky_windows, templates, todos,
    };
    use crate::models::{EnvVar, StickyWindowState, TemplateCodeBlock, TemplateTodo};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::UNIX_EPOCH;

    fn temp_dir(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "stickydev-backup-{label}-{}-{nanos}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    struct Seeded {
        conn: Connection,
        dir: PathBuf,
        spec_name: String,
    }

    fn seed(label: &str) -> Seeded {
        let dir = temp_dir(label);
        let attachments_dir = dir.join("attachments");
        fs::create_dir_all(&attachments_dir).expect("attachments dir");
        let mut conn = open_in_memory().expect("in-memory database");

        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let second_project = projects::create(&conn, "Docs", "sage").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        notes::update(
            &conn,
            note.id,
            notes::NoteUpdate {
                title: Some("Auth refactor"),
                pinned: Some(true),
                archived: Some(true),
                body_html: Some(
                    "<h2>Auth refactor</h2><ul><li><p>Rotate refresh tokens</p></li><li><p>Docs: <a href=\"https://example.com/auth\">https://example.com/auth</a></p></li></ul>",
                ),
                ..Default::default()
            },
        )
        .expect("note update");
        let todo = todos::create(&conn, note.id, "Write tests", "Body **md**").expect("todo");
        todos::update(&conn, todo.id, None, None, Some("done"), Some(false))
            .expect("todo done and hidden");
        code_blocks::create(&conn, note.id, "Fetch helper", "rust", "fn main() {}").expect("block");
        let command = shell_commands::create(
            &conn,
            note.id,
            "Run Integration Server",
            "wsl",
            "Ubuntu",
            "/home/dev/app",
            "npm run dev",
            &[EnvVar {
                key: "MODE".to_owned(),
                value: "test".to_owned(),
            }],
        )
        .expect("command");
        let group = command_groups::create(&conn, note.id, "WebMethod").expect("command group");
        command_groups::set_command(&mut conn, command.id, Some(group.id))
            .expect("group first command");
        let second_command = shell_commands::create(
            &conn,
            note.id,
            "Check API",
            "powershell",
            "",
            "C:\\dev\\app",
            "is",
            &[],
        )
        .expect("second command");
        command_groups::set_command(&mut conn, second_command.id, Some(group.id))
            .expect("group second command");
        let run = command_runs::start(&conn, &command, "tab").expect("run");
        command_runs::finish(&conn, run.id, "completed", Some(0)).expect("finish run");

        let stored = unique_stored_path(&attachments_dir, "spec.md").expect("stored path");
        fs::write(&stored, b"# Spec\noriginal bytes").expect("write stored file");
        attachments_db::create(
            &conn,
            attachments_db::NewAttachment {
                note_id: note.id,
                mode: "copy",
                source_path: "C:\\docs\\spec.md",
                stored_path: Some(stored.to_str().expect("utf8 path")),
                original_name: "spec.md",
                mime_type: "text/markdown",
                kind: "markdown",
                size_bytes: 21,
            },
        )
        .expect("copy attachment");
        attachments_db::create(
            &conn,
            attachments_db::NewAttachment {
                note_id: note.id,
                mode: "link",
                source_path: "C:\\docs\\handbook.pdf",
                stored_path: None,
                original_name: "handbook.pdf",
                mime_type: "application/pdf",
                kind: "pdf",
                size_bytes: 2048,
            },
        )
        .expect("link attachment");

        let trashed = notes::create(&conn, second_project.id).expect("trashed note");
        notes::soft_delete(&conn, trashed.id).expect("soft delete note");

        sticky_windows::save(
            &conn,
            &StickyWindowState {
                note_id: note.id,
                slot: 1,
                x: Some(40),
                y: Some(60),
                width: 360,
                height: 480,
                pinned: false,
            },
        )
        .expect("sticky window");
        templates::create(
            &conn,
            "Standup",
            "Standup",
            "<h2>Standup</h2><p>What I shipped yesterday.</p>",
            &[TemplateTodo {
                title: "What I did".to_owned(),
                body_markdown: "Yesterday.".to_owned(),
            }],
            &[TemplateCodeBlock {
                title: "Snippet".to_owned(),
                language: "rust".to_owned(),
                code: "fn main() {}".to_owned(),
            }],
        )
        .expect("template");

        Seeded {
            conn,
            dir,
            spec_name: stored
                .file_name()
                .expect("file name")
                .to_string_lossy()
                .into_owned(),
        }
    }

    fn export_bytes(conn: &Connection, dir: &Path) -> Vec<u8> {
        let target = dir.join("backup.json");
        export_to_path(conn, &dir.join("attachments"), &target).expect("export");
        assert!(
            !dir.join("backup.json.tmp").exists(),
            "temp file must be renamed"
        );
        fs::read(&target).expect("read backup")
    }

    fn fresh_profile(label: &str) -> (Connection, PathBuf) {
        let dir = temp_dir(label);
        let conn = db::open(&dir.join("stickydev.db")).expect("fresh database");
        (conn, dir)
    }

    #[test]
    fn export_then_import_on_a_fresh_profile_reproduces_everything() {
        let seeded = seed("roundtrip");
        let bytes = export_bytes(&seeded.conn, &seeded.dir);
        let backup_path = seeded.dir.join("backup.json");

        let summary = inspect_path(&backup_path).expect("inspect");
        assert_eq!(summary.schema_version as i64, db::latest_version());
        assert_eq!(summary.projects, 2);
        assert_eq!(summary.notes, 2);
        assert_eq!(summary.todos, 1);
        assert_eq!(summary.code_blocks, 1);
        assert_eq!(summary.attachments, 2);
        assert_eq!(summary.attachment_files, 1);
        assert_eq!(summary.commands, 2);
        assert_eq!(summary.command_groups, 1);
        assert_eq!(summary.command_runs, 1);

        let (mut fresh, fresh_dir) = fresh_profile("roundtrip-fresh");
        let before = projects::list(&fresh).expect("fresh projects");
        assert!(before.is_empty());
        let imported = import_from_bytes(
            &mut fresh,
            &fresh_dir.join("attachments"),
            &fresh_dir.join("backups"),
            &bytes,
        )
        .expect("import");
        assert_eq!(imported, summary);
        assert!(
            !fresh_dir.join("backups").exists(),
            "importing into an empty profile needs no pre-import snapshot"
        );

        assert_eq!(
            projects::list(&fresh).expect("projects"),
            projects::list(&seeded.conn).expect("projects")
        );
        assert_eq!(
            notes::list(&fresh).expect("notes"),
            notes::list(&seeded.conn).expect("notes")
        );
        assert_eq!(
            notes::list_all(&fresh).expect("all notes"),
            notes::list_all(&seeded.conn).expect("all notes")
        );
        assert_eq!(
            todos::list(&fresh).expect("todos"),
            todos::list(&seeded.conn).expect("todos")
        );
        assert!(
            !todos::list(&fresh).expect("todos")[0].show_on_sticky,
            "hidden sticky visibility must survive the round trip"
        );
        assert!(code_blocks::list(&fresh).expect("blocks")[0].show_on_sticky);
        assert!(attachments_db::list(&fresh).expect("attachments")[0].show_on_sticky);
        assert!(shell_commands::list(&fresh).expect("commands")[0].show_on_sticky);
        assert_eq!(
            code_blocks::list(&fresh).expect("blocks"),
            code_blocks::list(&seeded.conn).expect("blocks")
        );
        assert_eq!(
            shell_commands::list(&fresh).expect("commands"),
            shell_commands::list(&seeded.conn).expect("commands")
        );
        assert_eq!(
            command_groups::list(&fresh).expect("command groups"),
            command_groups::list(&seeded.conn).expect("command groups")
        );
        let imported_commands = shell_commands::list(&fresh).expect("commands");
        assert_eq!(imported_commands.len(), 2);
        assert!(imported_commands
            .iter()
            .all(|command| command.group_id == Some(imported_commands[0].group_id.unwrap())));
        assert_eq!(
            imported_commands
                .iter()
                .map(|command| command.group_order)
                .collect::<Vec<_>>(),
            vec![0, 1]
        );
        assert_eq!(
            command_runs::list_all(&fresh).expect("runs"),
            command_runs::list_all(&seeded.conn).expect("runs")
        );
        assert_eq!(
            templates::list_user(&fresh).expect("user templates"),
            templates::list_user(&seeded.conn).expect("user templates")
        );
        assert_eq!(
            templates::list(&fresh).expect("templates").len(),
            4,
            "built-in templates stay in place alongside imported ones"
        );
        assert_eq!(
            sticky_windows::list(&fresh).expect("windows"),
            sticky_windows::list(&seeded.conn).expect("windows")
        );
        let archived_note =
            notes::get(&fresh, notes::list(&fresh).expect("notes")[0].id).expect("first note");
        assert!(
            archived_note.archived_at.is_some(),
            "archived state must survive the round trip"
        );
        assert!(
            archived_note.body_html.contains("Rotate refresh tokens"),
            "note content must survive the round trip"
        );
        let imported_template = templates::list_user(&fresh)
            .expect("user templates")
            .into_iter()
            .next()
            .expect("imported template");
        assert_eq!(
            imported_template.body_html,
            "<h2>Standup</h2><p>What I shipped yesterday.</p>"
        );

        let imported_attachments = attachments_db::list(&fresh).expect("attachments");
        assert_eq!(imported_attachments.len(), 2);
        let copy = imported_attachments
            .iter()
            .find(|attachment| attachment.mode == "copy")
            .expect("copy attachment");
        let link = imported_attachments
            .iter()
            .find(|attachment| attachment.mode == "link")
            .expect("link attachment");
        assert_eq!(link.stored_path, None);
        assert_eq!(link.source_path, "C:\\docs\\handbook.pdf");
        let stored_path = PathBuf::from(copy.stored_path.as_deref().expect("stored path"));
        assert!(stored_path.starts_with(fresh_dir.join("attachments")));
        assert_eq!(
            fs::read(&stored_path).expect("imported file"),
            b"# Spec\noriginal bytes"
        );
        assert_eq!(copy.size_bytes, 21);
        assert_eq!(copy.id, seeded_attachment_id(&seeded.conn, "copy"));
    }

    fn seeded_attachment_id(conn: &Connection, mode: &str) -> i64 {
        attachments_db::list(conn)
            .expect("attachments")
            .into_iter()
            .find(|attachment| attachment.mode == mode)
            .expect("attachment")
            .id
    }

    #[test]
    fn import_over_existing_data_keeps_a_snapshot_and_old_files() {
        let first = seed("replace-first");
        let first_bytes = export_bytes(&first.conn, &first.dir);
        let (mut conn, dir) = fresh_profile("replace");
        let attachments_dir = dir.join("attachments");
        let backups = dir.join("backups");
        import_from_bytes(&mut conn, &attachments_dir, &backups, &first_bytes)
            .expect("first import");
        let first_copy = attachments_db::list(&conn)
            .expect("attachments")
            .into_iter()
            .find(|attachment| attachment.mode == "copy")
            .expect("copy attachment");
        let first_file = PathBuf::from(first_copy.stored_path.expect("stored path"));
        assert!(first_file.is_file());

        let changed = String::from_utf8(first_bytes)
            .expect("utf8")
            .replace("Write tests", "Renamed todo");
        import_from_bytes(&mut conn, &attachments_dir, &backups, changed.as_bytes())
            .expect("second import");

        let todos_now = todos::list(&conn).expect("todos");
        assert_eq!(todos_now.len(), 1);
        assert_eq!(todos_now[0].title, "Renamed todo");
        assert!(
            first_file.is_file(),
            "old stored files are not removed by an import"
        );
        let copy = attachments_db::list(&conn)
            .expect("attachments")
            .into_iter()
            .find(|attachment| attachment.mode == "copy")
            .expect("copy attachment");
        let new_path = PathBuf::from(copy.stored_path.as_deref().expect("stored path"));
        assert_ne!(
            new_path, first_file,
            "the new copy gets its own stored path"
        );
        assert!(new_path.is_file());
        let snapshots: Vec<_> = fs::read_dir(&backups)
            .expect("backups")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(snapshots.len(), 1);
        assert!(snapshots[0].starts_with("pre-import-"), "{snapshots:?}");
    }

    #[test]
    fn export_fails_when_a_stored_file_is_missing_outside_storage_or_too_large() {
        let seeded = seed("broken-copy");
        let attachments_dir = seeded.dir.join("attachments");
        fs::remove_file(attachments_dir.join(&seeded.spec_name)).expect("remove stored file");
        let error = export_to_path(&seeded.conn, &attachments_dir, &seeded.dir.join("out.json"))
            .expect_err("missing stored file");
        assert!(error.to_string().contains("missing"), "{error}");
        assert!(!seeded.dir.join("out.json").exists());
        assert!(!seeded.dir.join("out.json.tmp").exists());

        let (conn, dir) = fresh_profile("outside");
        fs::create_dir_all(dir.join("attachments")).expect("attachments dir");
        let project = projects::create(&conn, "Core API", "amber").expect("project");
        let note = notes::create(&conn, project.id).expect("note");
        let outside = dir.join("outside.txt");
        fs::write(&outside, b"secret").expect("write outside");
        attachments_db::create(
            &conn,
            attachments_db::NewAttachment {
                note_id: note.id,
                mode: "copy",
                source_path: "C:\\elsewhere\\outside.txt",
                stored_path: outside.to_str(),
                original_name: "outside.txt",
                mime_type: "text/plain",
                kind: "text",
                size_bytes: 6,
            },
        )
        .expect("attachment");
        let error = export_to_path(&conn, &dir.join("attachments"), &dir.join("out.json"))
            .expect_err("outside storage");
        assert!(
            error.to_string().contains("not inside StickyDev storage"),
            "{error}"
        );
    }

    #[test]
    fn import_rejects_tampered_or_unusable_backups_without_touching_data() {
        let seeded = seed("tampered");
        let original: serde_json::Value =
            serde_json::from_slice(&export_bytes(&seeded.conn, &seeded.dir)).expect("json");

        let (mut conn, dir) = fresh_profile("tampered-target");
        let attachments_dir = dir.join("attachments");
        let backups = dir.join("backups");
        import_from_bytes(
            &mut conn,
            &attachments_dir,
            &backups,
            serde_json::to_vec(&original).expect("bytes").as_slice(),
        )
        .expect("baseline import");
        let baseline_projects = projects::list(&conn).expect("projects");

        type JsonMutation = Box<dyn Fn(&mut serde_json::Value)>;
        let cases: Vec<(&str, JsonMutation, &str)> = vec![
            (
                "wrong format",
                Box::new(|value| value["format"] = serde_json::json!("something-else")),
                "not a StickyDev backup",
            ),
            (
                "newer format",
                Box::new(|value| value["formatVersion"] = serde_json::json!(2)),
                "format version",
            ),
            (
                "newer schema",
                Box::new(|value| value["schemaVersion"] = serde_json::json!(99)),
                "newer version of StickyDev",
            ),
            (
                "duplicate project id",
                Box::new(|value| {
                    let first = value["data"]["projects"][0].clone();
                    value["data"]["projects"]
                        .as_array_mut()
                        .expect("projects")
                        .push(first);
                }),
                "project ids must be unique",
            ),
            (
                "orphan note",
                Box::new(|value| value["data"]["notes"][0]["projectId"] = serde_json::json!(999)),
                "refers to a project that is not in the backup",
            ),
            (
                "oversized note content",
                Box::new(|value| {
                    value["data"]["notes"][0]["bodyHtml"] = serde_json::json!("x".repeat(100_001));
                }),
                "Note content is too long",
            ),
            (
                "oversized template content",
                Box::new(|value| {
                    value["data"]["templates"][0]["bodyHtml"] =
                        serde_json::json!("x".repeat(100_001));
                }),
                "Note content is too long",
            ),
            (
                "bad color",
                Box::new(|value| value["data"]["projects"][0]["color"] = serde_json::json!("neon")),
                "Unknown color",
            ),
            (
                "missing stored file entry",
                Box::new(|value| {
                    value["files"] = serde_json::json!([]);
                }),
                "missing its stored file",
            ),
            (
                "bad base64",
                Box::new(|value| {
                    value["files"][0]["dataBase64"] = serde_json::json!("***not base64***")
                }),
                "not valid base64",
            ),
            (
                "size mismatch",
                Box::new(|value| {
                    value["files"][0]["sizeBytes"] = serde_json::json!(999);
                    value["data"]["attachments"][0]["sizeBytes"] = serde_json::json!(999);
                }),
                "does not match its recorded size",
            ),
            (
                "missing command cwd",
                Box::new(|value| value["data"]["commands"][0]["cwd"] = serde_json::json!("   ")),
                "Working folder cannot be empty",
            ),
            (
                "duplicate command group id",
                Box::new(|value| {
                    let first = value["data"]["commandGroups"][0].clone();
                    value["data"]["commandGroups"]
                        .as_array_mut()
                        .expect("command groups")
                        .push(first);
                }),
                "command group ids must be unique",
            ),
            (
                "orphan command group",
                Box::new(|value| {
                    value["data"]["commandGroups"][0]["noteId"] = serde_json::json!(999);
                }),
                "command group 1 refers to a note that is not in the backup",
            ),
            (
                "empty command group title",
                Box::new(|value| {
                    value["data"]["commandGroups"][0]["title"] = serde_json::json!("   ");
                }),
                "Command group title cannot be empty",
            ),
            (
                "orphan command group reference",
                Box::new(|value| {
                    value["data"]["commands"][0]["groupId"] = serde_json::json!(999);
                }),
                "refers to a command group that is not in the backup",
            ),
            (
                "command group from another note",
                Box::new(|value| {
                    let command_note = value["data"]["commands"][0]["noteId"].clone();
                    let other_note = value["data"]["notes"]
                        .as_array()
                        .expect("notes")
                        .iter()
                        .find(|note| note["id"] != command_note)
                        .expect("other note")["id"]
                        .clone();
                    value["data"]["commands"][0]["noteId"] = other_note;
                }),
                "refers to a command group from a different note",
            ),
            (
                "negative command group order",
                Box::new(|value| {
                    value["data"]["commands"][0]["groupOrder"] = serde_json::json!(-1);
                }),
                "has a negative group order",
            ),
            (
                "invalid command env var key",
                Box::new(|value| {
                    value["data"]["commands"][0]["envVars"] =
                        serde_json::json!([{"key": "BAD KEY", "value": "x"}]);
                }),
                "can only use letters",
            ),
            (
                "orphan command run",
                Box::new(|value| {
                    value["data"]["commandRuns"][0]["noteId"] = serde_json::json!(999);
                }),
                "command run 1 refers to a note that is not in the backup",
            ),
            (
                "unknown command run status",
                Box::new(|value| {
                    value["data"]["commandRuns"][0]["status"] = serde_json::json!("paused");
                }),
                "unknown status",
            ),
            (
                "built-in template in backup",
                Box::new(|value| {
                    value["data"]["templates"][0]["builtin"] = serde_json::json!(true)
                }),
                "built-in templates cannot be imported",
            ),
            (
                "orphan sticky window",
                Box::new(|value| {
                    value["data"]["stickyWindows"][0]["noteId"] = serde_json::json!(999);
                }),
                "sticky window refers to note 999",
            ),
            (
                "oversized sticky window",
                Box::new(|value| {
                    value["data"]["stickyWindows"][0]["width"] = serde_json::json!(9000);
                }),
                "sticky window size is out of range",
            ),
        ];
        for (name, tamper, expected) in cases {
            let mut value = original.clone();
            tamper(&mut value);
            let bytes = serde_json::to_vec(&value).expect("bytes");
            let error =
                import_from_bytes(&mut conn, &attachments_dir, &backups, &bytes).expect_err(name);
            assert!(
                error.to_string().contains(expected),
                "case {name}: expected {expected:?} in {error}"
            );
            assert_eq!(
                projects::list(&conn).expect("projects"),
                baseline_projects,
                "case {name}: existing data must be untouched"
            );
        }

        let not_json = b"definitely not json".to_vec();
        let error = import_from_bytes(&mut conn, &attachments_dir, &backups, &not_json)
            .expect_err("not json");
        assert!(
            error
                .to_string()
                .contains("not a valid StickyDev backup file"),
            "{error}"
        );
        assert_eq!(projects::list(&conn).expect("projects"), baseline_projects);
    }

    #[test]
    fn backups_from_older_schema_versions_still_import() {
        let seeded = seed("older-schema");
        let original: serde_json::Value =
            serde_json::from_slice(&export_bytes(&seeded.conn, &seeded.dir)).expect("json");
        let mut older = original.clone();
        older["schemaVersion"] = serde_json::json!(4);
        older["data"]["templates"] = serde_json::json!([]);
        older["data"]["stickyWindows"] = serde_json::json!([]);
        for note in older["data"]["notes"].as_array_mut().expect("notes") {
            note.as_object_mut().expect("note").remove("archivedAt");
            note.as_object_mut().expect("note").remove("bodyHtml");
        }
        for key in ["todos", "codeBlocks", "attachments", "commands"] {
            for row in older["data"][key].as_array_mut().expect(key) {
                row.as_object_mut().expect(key).remove("showOnSticky");
            }
        }
        older["data"]
            .as_object_mut()
            .expect("data")
            .remove("commandGroups");
        for command in older["data"]["commands"].as_array_mut().expect("commands") {
            let object = command.as_object_mut().expect("command");
            object.remove("groupId");
            object.remove("groupOrder");
        }
        let (mut fresh, dir) = fresh_profile("older-schema-target");
        import_from_bytes(
            &mut fresh,
            &dir.join("attachments"),
            &dir.join("backups"),
            serde_json::to_vec(&older).expect("bytes").as_slice(),
        )
        .expect("import older backup");

        let names: Vec<String> = templates::list(&fresh)
            .expect("templates")
            .into_iter()
            .map(|item| item.name)
            .collect();
        assert!(names.contains(&"Bug investigation".to_owned()));
        assert!(!names.contains(&"Standup".to_owned()));
        assert!(sticky_windows::list(&fresh).expect("windows").is_empty());
        let imported_notes = notes::list(&fresh).expect("notes");
        assert!(imported_notes.iter().all(|note| note.archived_at.is_none()));
        assert!(
            imported_notes.iter().all(|note| note.body_html.is_empty()),
            "older backups without note content import with empty bodies"
        );
        assert!(
            todos::list(&fresh)
                .expect("todos")
                .iter()
                .all(|todo| todo.show_on_sticky),
            "older backups without sticky visibility default to visible"
        );
        assert!(code_blocks::list(&fresh)
            .expect("blocks")
            .iter()
            .all(|block| block.show_on_sticky));
        assert!(attachments_db::list(&fresh)
            .expect("attachments")
            .iter()
            .all(|attachment| attachment.show_on_sticky));
        assert!(shell_commands::list(&fresh)
            .expect("commands")
            .iter()
            .all(|command| command.show_on_sticky));
        assert!(
            command_groups::list(&fresh)
                .expect("command groups")
                .is_empty(),
            "older backups without command groups import without groups"
        );
        assert!(shell_commands::list(&fresh)
            .expect("commands")
            .iter()
            .all(|command| command.group_id.is_none() && command.group_order == 0));

        let mut zero = original.clone();
        zero["schemaVersion"] = serde_json::json!(0);
        let error = import_from_bytes(
            &mut fresh,
            &dir.join("attachments"),
            &dir.join("backups"),
            serde_json::to_vec(&zero).expect("bytes").as_slice(),
        )
        .expect_err("missing schema version");
        assert!(error.to_string().contains("schema version"), "{error}");
    }

    #[test]
    fn backups_with_legacy_body_markdown_import_into_body_html() {
        let seeded = seed("legacy-markdown");
        let original: serde_json::Value =
            serde_json::from_slice(&export_bytes(&seeded.conn, &seeded.dir)).expect("json");
        let mut legacy = original.clone();
        legacy["schemaVersion"] = serde_json::json!(7);
        for note in legacy["data"]["notes"].as_array_mut().expect("notes") {
            let object = note.as_object_mut().expect("note");
            let body = object.remove("bodyHtml").expect("bodyHtml");
            object.insert("bodyMarkdown".to_owned(), body);
        }
        for template in legacy["data"]["templates"]
            .as_array_mut()
            .expect("templates")
        {
            let object = template.as_object_mut().expect("template");
            let body = object.remove("bodyHtml").expect("bodyHtml");
            object.insert("bodyMarkdown".to_owned(), body);
        }
        let (mut fresh, dir) = fresh_profile("legacy-markdown-target");
        import_from_bytes(
            &mut fresh,
            &dir.join("attachments"),
            &dir.join("backups"),
            serde_json::to_vec(&legacy).expect("bytes").as_slice(),
        )
        .expect("import legacy backup");
        let imported_notes = notes::list_all(&fresh).expect("notes");
        assert!(imported_notes
            .iter()
            .any(|note| note.body_html.contains("Rotate refresh tokens")));
        let imported_template = templates::list_user(&fresh)
            .expect("user templates")
            .into_iter()
            .next()
            .expect("imported template");
        assert!(imported_template
            .body_html
            .contains("What I shipped yesterday"));
    }

    #[test]
    fn successful_import_rolls_back_cleanly_when_rows_are_validated_again() {
        let seeded = seed("valid-check");
        let good_bytes = export_bytes(&seeded.conn, &seeded.dir);
        let (mut conn, dir) = fresh_profile("valid-target");
        let attachments_dir = dir.join("attachments");
        let backups = dir.join("backups");

        let mut broken: serde_json::Value = serde_json::from_slice(&good_bytes).expect("json");
        broken["data"]["commands"][0]["shell"] = serde_json::json!("fish");
        let error = import_from_bytes(
            &mut conn,
            &attachments_dir,
            &backups,
            serde_json::to_vec(&broken).expect("bytes").as_slice(),
        )
        .expect_err("unsupported shell");
        assert!(error.to_string().contains("unsupported shell"), "{error}");
        assert!(projects::list(&conn).expect("projects").is_empty());
        assert!(
            !attachments_dir.exists(),
            "a rejected backup writes no stored files"
        );

        let result =
            import_from_bytes(&mut conn, &attachments_dir, &backups, &good_bytes).expect("import");
        assert_eq!(result.projects, 2);
        let stored: Vec<_> = fs::read_dir(&attachments_dir)
            .expect("attachments dir")
            .collect();
        assert_eq!(
            stored.len(),
            1,
            "only the copied attachment is stored on disk"
        );
    }

    #[test]
    fn export_backup_requires_a_passphrase() {
        let missing = require_export_passphrase(None).expect_err("missing passphrase");
        assert!(
            missing
                .to_string()
                .contains("Enter a passphrase to encrypt the backup"),
            "{missing}"
        );
        let blank =
            require_export_passphrase(Some("   ".to_owned())).expect_err("blank passphrase");
        assert!(
            blank
                .to_string()
                .contains("Enter a passphrase to encrypt the backup"),
            "{blank}"
        );
        let passphrase = "correct horse battery".to_owned();
        assert_eq!(
            require_export_passphrase(Some(passphrase.clone())).expect("passphrase"),
            passphrase
        );
    }

    #[test]
    fn encrypted_export_requires_the_passphrase_to_inspect_and_import() {
        let seeded = seed("encrypted");
        let plain_target = seeded.dir.join("legacy-plain.json");
        export_to_path(&seeded.conn, &seeded.dir.join("attachments"), &plain_target)
            .expect("plain export");
        assert!(!path_is_encrypted(&plain_target).expect("plain check"));

        let target = seeded.dir.join("stickydev-backup.stn");
        let passphrase = "correct horse battery";
        let summary = export_to_path_with_passphrase(
            &seeded.conn,
            &seeded.dir.join("attachments"),
            &target,
            Some(passphrase),
        )
        .expect("encrypted export");
        assert_eq!(summary.projects, 2);
        assert!(path_is_encrypted(&target).expect("encrypted check"));
        let raw = fs::read(&target).expect("read encrypted");
        let haystack = String::from_utf8_lossy(&raw);
        assert!(!haystack.contains("Core API"));
        assert!(!haystack.contains("Auth refactor"));
        assert!(!haystack.contains("stickydev-backup"));
        assert!(!haystack.starts_with('{'));

        let missing = inspect_path(&target).expect_err("passphrase required");
        assert!(missing.to_string().contains("encrypted"), "{missing}");
        let wrong =
            inspect_path_with_passphrase(&target, Some("wrong passphrase")).expect_err("wrong");
        assert!(wrong.to_string().contains("Could not decrypt"), "{wrong}");
        let inspected =
            inspect_path_with_passphrase(&target, Some(passphrase)).expect("inspect encrypted");
        assert_eq!(inspected, summary);

        let (mut fresh, fresh_dir) = fresh_profile("encrypted-fresh");
        let attachments_dir = fresh_dir.join("attachments");
        let backups = fresh_dir.join("backups");
        let error = import_from_path(&mut fresh, &attachments_dir, &backups, &target)
            .expect_err("passphrase required for import");
        assert!(error.to_string().contains("encrypted"), "{error}");
        assert!(projects::list(&fresh).expect("projects").is_empty());
        import_from_path_with_passphrase(
            &mut fresh,
            &attachments_dir,
            &backups,
            &target,
            Some(passphrase),
        )
        .expect("encrypted import");
        assert_eq!(
            projects::list(&fresh).expect("projects"),
            projects::list(&seeded.conn).expect("projects")
        );
        assert_eq!(
            notes::list(&fresh).expect("notes"),
            notes::list(&seeded.conn).expect("notes")
        );

        let too_short = seeded.dir.join("short.stn");
        let error = export_to_path_with_passphrase(
            &seeded.conn,
            &seeded.dir.join("attachments"),
            &too_short,
            Some("short"),
        )
        .expect_err("short passphrase");
        assert!(
            error.to_string().contains("at least 8 characters"),
            "{error}"
        );
        assert!(!too_short.exists(), "rejected export writes no file");
    }
}
