use serde::{Deserialize, Serialize};

use crate::settings::Settings;

fn default_show_on_sticky() -> bool {
    true
}

fn default_command_kind() -> String {
    "shell".to_owned()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    pub project_id: i64,
    pub title: String,
    pub color: String,
    pub pinned: bool,
    pub sort_order: i64,
    pub trusted_for_commands: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    #[serde(default)]
    pub archived_at: Option<String>,
    #[serde(default, alias = "bodyMarkdown")]
    pub body_html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    pub id: i64,
    pub note_id: i64,
    pub title: String,
    pub body_markdown: String,
    pub status: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default = "default_show_on_sticky")]
    pub show_on_sticky: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: i64,
    pub note_id: i64,
    pub mode: String,
    pub source_path: String,
    pub stored_path: Option<String>,
    pub original_name: String,
    pub mime_type: String,
    pub kind: String,
    pub size_bytes: i64,
    pub sort_order: i64,
    pub created_at: String,
    #[serde(default = "default_show_on_sticky")]
    pub show_on_sticky: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CodeBlock {
    pub id: i64,
    pub note_id: i64,
    pub title: String,
    pub language: String,
    pub code: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default = "default_show_on_sticky")]
    pub show_on_sticky: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommandGroup {
    pub id: i64,
    pub note_id: i64,
    pub title: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub id: i64,
    pub note_id: i64,
    pub title: String,
    #[serde(default = "default_command_kind")]
    pub kind: String,
    pub shell: String,
    pub wsl_distro: String,
    pub cwd: String,
    pub command_text: String,
    #[serde(default)]
    pub app_path: String,
    #[serde(default)]
    pub app_icon: String,
    #[serde(default)]
    pub env_vars: Vec<EnvVar>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default = "default_show_on_sticky")]
    pub show_on_sticky: bool,
    #[serde(default)]
    pub group_id: Option<i64>,
    #[serde(default)]
    pub group_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommandRun {
    pub id: i64,
    pub note_id: i64,
    pub command_id: Option<i64>,
    pub title: String,
    #[serde(default = "default_command_kind")]
    pub kind: String,
    pub shell: String,
    pub wsl_distro: String,
    pub cwd: String,
    pub command_text: String,
    #[serde(default)]
    pub app_path: String,
    pub env_vars: Vec<EnvVar>,
    pub run_mode: String,
    pub status: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StickyWindowState {
    pub note_id: i64,
    pub slot: i64,
    pub x: Option<i64>,
    pub y: Option<i64>,
    pub width: i64,
    pub height: i64,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TemplateTodo {
    pub title: String,
    #[serde(default)]
    pub body_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TemplateCodeBlock {
    #[serde(default)]
    pub title: String,
    pub language: String,
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteTemplate {
    pub id: i64,
    pub name: String,
    pub title: String,
    #[serde(default, alias = "bodyMarkdown")]
    pub body_html: String,
    #[serde(default)]
    pub todos: Vec<TemplateTodo>,
    #[serde(default)]
    pub code_blocks: Vec<TemplateCodeBlock>,
    #[serde(default)]
    pub builtin: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceData {
    pub projects: Vec<Project>,
    pub notes: Vec<Note>,
    pub todos: Vec<Todo>,
    pub code_blocks: Vec<CodeBlock>,
    pub attachments: Vec<Attachment>,
    pub commands: Vec<Command>,
    pub command_groups: Vec<CommandGroup>,
    pub templates: Vec<NoteTemplate>,
    pub settings: Settings,
    pub available_shells: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrashedProject {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub deleted_at: String,
    pub note_count: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrashedNote {
    pub id: i64,
    pub project_id: i64,
    pub project_name: String,
    pub title: String,
    pub color: String,
    pub deleted_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrashData {
    pub projects: Vec<TrashedProject>,
    pub notes: Vec<TrashedNote>,
}
