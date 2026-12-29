import { invoke, type Channel } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type {
  Attachment,
  BackupSummary,
  CodeBlock,
  Command,
  CommandGroup,
  CommandRun,
  EnvVar,
  InstalledApp,
  NewWindowResult,
  Note,
  NoteTemplate,
  Project,
  Settings,
  StickyWindowInfo,
  TemplateCodeBlock,
  TemplateTodo,
  Todo,
  TrashData,
  UpdateDownloadEvent,
  UpdateDownloadResult,
  UpdateInfo,
  UpdateStatus,
  WorkspaceData,
} from "../types";

export function bootstrap(): Promise<WorkspaceData> {
  return invoke<WorkspaceData>("bootstrap");
}

export function updateSettings(settings: Settings): Promise<Settings> {
  return invoke<Settings>("update_settings", { settings });
}

export function createProject(name: string, color: string): Promise<Project> {
  return invoke<Project>("create_project", { name, color });
}

export function updateProject(
  id: number,
  patch: { name?: string; color?: string },
): Promise<Project> {
  return invoke<Project>("update_project", { id, ...patch });
}

export function deleteProject(id: number): Promise<void> {
  return invoke<void>("delete_project", { id });
}

export function reorderProjects(orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_projects", { orderedIds });
}

export function takePendingAction(): Promise<string | null> {
  return invoke<string | null>("take_pending_action");
}

export function createNote(projectId: number): Promise<Note> {
  return invoke<Note>("create_note", { projectId });
}

export function updateNote(
  id: number,
  patch: {
    title?: string;
    color?: string;
    pinned?: boolean;
    trustedForCommands?: boolean;
    archived?: boolean;
    bodyHtml?: string;
  },
): Promise<Note> {
  return invoke<Note>("update_note", { id, ...patch });
}

export function deleteNote(id: number): Promise<void> {
  return invoke<void>("delete_note", { id });
}

export function moveNote(id: number, projectId: number): Promise<Note> {
  return invoke<Note>("move_note", { id, projectId });
}

export function reorderNotes(projectId: number, orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_notes", { projectId, orderedIds });
}

export function listTrash(): Promise<TrashData> {
  return invoke<TrashData>("list_trash");
}

export function restoreProject(id: number): Promise<void> {
  return invoke<void>("restore_project", { id });
}

export function restoreNote(id: number): Promise<void> {
  return invoke<void>("restore_note", { id });
}

export function purgeProject(id: number): Promise<void> {
  return invoke<void>("purge_project", { id });
}

export function purgeNote(id: number): Promise<void> {
  return invoke<void>("purge_note", { id });
}

export function exportBackup(path: string, passphrase: string): Promise<BackupSummary> {
  return invoke<BackupSummary>("export_backup", { path, passphrase });
}

export function inspectBackup(path: string, passphrase?: string): Promise<BackupSummary> {
  return invoke<BackupSummary>("inspect_backup", { path, passphrase: passphrase ?? null });
}

export function importBackup(path: string, passphrase?: string): Promise<BackupSummary> {
  return invoke<BackupSummary>("import_backup", { path, passphrase: passphrase ?? null });
}

export function backupIsEncrypted(path: string): Promise<boolean> {
  return invoke<boolean>("backup_is_encrypted", { path });
}

export function openDataFolder(): Promise<void> {
  return invoke<void>("open_data_folder");
}

export function createTodo(noteId: number, title: string, bodyMarkdown: string): Promise<Todo> {
  return invoke<Todo>("create_todo", { noteId, title, bodyMarkdown });
}

export function updateTodo(
  id: number,
  patch: { title?: string; bodyMarkdown?: string; status?: string; showOnSticky?: boolean },
): Promise<Todo> {
  return invoke<Todo>("update_todo", { id, ...patch });
}

export function deleteTodo(id: number): Promise<void> {
  return invoke<void>("delete_todo", { id });
}

export function reorderTodos(noteId: number, orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_todos", { noteId, orderedIds });
}

export function createCodeBlock(
  noteId: number,
  language: string,
  code: string,
  title = "",
): Promise<CodeBlock> {
  return invoke<CodeBlock>("create_code_block", { noteId, title, language, code });
}

export function updateCodeBlock(
  id: number,
  patch: {
    title?: string;
    language?: string;
    code?: string;
    showOnSticky?: boolean;
  },
): Promise<CodeBlock> {
  return invoke<CodeBlock>("update_code_block", { id, ...patch });
}

export function deleteCodeBlock(id: number): Promise<void> {
  return invoke<void>("delete_code_block", { id });
}

export function reorderCodeBlocks(noteId: number, orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_code_blocks", { noteId, orderedIds });
}

export function reorderCommands(noteId: number, orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_commands", { noteId, orderedIds });
}

export function reorderAttachments(noteId: number, orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_attachments", { noteId, orderedIds });
}

export function createTemplate(
  name: string,
  title: string,
  bodyHtml: string,
  todos: TemplateTodo[],
  codeBlocks: TemplateCodeBlock[],
): Promise<NoteTemplate> {
  return invoke<NoteTemplate>("create_template", {
    name,
    title,
    bodyHtml,
    todos,
    codeBlocks,
  });
}

export function deleteTemplate(id: number): Promise<void> {
  return invoke<void>("delete_template", { id });
}

export function createNoteFromTemplate(projectId: number, templateId: number): Promise<Note> {
  return invoke<Note>("create_note_from_template", { projectId, templateId });
}

export function addAttachmentCopy(noteId: number, sourcePath: string): Promise<Attachment> {
  return invoke<Attachment>("add_attachment_copy", { noteId, sourcePath });
}

export function addAttachmentLink(noteId: number, sourcePath: string): Promise<Attachment> {
  return invoke<Attachment>("add_attachment_link", { noteId, sourcePath });
}

export function deleteAttachment(id: number): Promise<Attachment> {
  return invoke<Attachment>("delete_attachment", { id });
}

export function readAttachmentBytes(id: number): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("read_attachment_bytes", { id });
}

export function readAttachmentText(id: number): Promise<string> {
  return invoke<string>("read_attachment_text", { id });
}

export function openAttachmentDefault(id: number): Promise<void> {
  return invoke<void>("open_attachment_default", { id });
}

export function renameAttachment(id: number, name: string): Promise<Attachment> {
  return invoke<Attachment>("rename_attachment", { id, name });
}

export function updateAttachmentVisibility(id: number, showOnSticky: boolean): Promise<Attachment> {
  return invoke<Attachment>("update_attachment_visibility", { id, showOnSticky });
}

export function relinkAttachment(id: number, sourcePath: string): Promise<Attachment> {
  return invoke<Attachment>("relink_attachment", { id, sourcePath });
}

export function openExternalLink(url: string): Promise<void> {
  return invoke<void>("open_external_link", { url });
}

export function createCommand(
  noteId: number,
  input: {
    title: string;
    kind: string;
    shell: string;
    wslDistro: string;
    cwd: string;
    commandText: string;
    appPath: string;
    appIcon: string;
    envVars: EnvVar[];
  },
): Promise<Command> {
  return invoke<Command>("create_command", { noteId, ...input });
}

export function updateCommand(
  id: number,
  patch: {
    title?: string;
    kind?: string;
    shell?: string;
    wslDistro?: string;
    cwd?: string;
    commandText?: string;
    appPath?: string;
    appIcon?: string;
    envVars?: EnvVar[];
    showOnSticky?: boolean;
  },
): Promise<Command> {
  return invoke<Command>("update_command", { id, ...patch });
}

export function listInstalledApps(refresh = false): Promise<InstalledApp[]> {
  return invoke<InstalledApp[]>("list_installed_apps", { refresh });
}

export function inspectApp(path: string): Promise<InstalledApp> {
  return invoke<InstalledApp>("inspect_app", { path });
}

export function runAppCommand(commandId: number): Promise<CommandRun> {
  return invoke<CommandRun>("run_app_command", { commandId });
}

export function deleteCommand(id: number): Promise<void> {
  return invoke<void>("delete_command", { id });
}

export function createCommandGroup(noteId: number, title: string): Promise<CommandGroup> {
  return invoke<CommandGroup>("create_command_group", { noteId, title });
}

export function updateCommandGroup(id: number, title: string): Promise<CommandGroup> {
  return invoke<CommandGroup>("update_command_group", { id, title });
}

export function deleteCommandGroup(id: number): Promise<void> {
  return invoke<void>("delete_command_group", { id });
}

export function setCommandGroup(commandId: number, groupId: number | null): Promise<Command> {
  return invoke<Command>("set_command_group", { commandId, groupId });
}

export function reorderGroupCommands(groupId: number, orderedIds: number[]): Promise<void> {
  return invoke<void>("reorder_group_commands", { groupId, orderedIds });
}

export function listCommandRuns(noteId: number): Promise<CommandRun[]> {
  return invoke<CommandRun[]>("list_command_runs", { noteId });
}

export function startTerminal(
  sessionId: string,
  commandId: number,
  cols: number,
  rows: number,
): Promise<void> {
  return invoke<void>("start_terminal", { sessionId, commandId, cols, rows });
}

export function writeTerminal(sessionId: string, data: string): Promise<void> {
  return invoke<void>("write_terminal", { sessionId, data });
}

export function resizeTerminal(sessionId: string, cols: number, rows: number): Promise<void> {
  return invoke<void>("resize_terminal", { sessionId, cols, rows });
}

export function terminalIsRunning(sessionId: string): Promise<boolean> {
  return invoke<boolean>("terminal_is_running", { sessionId });
}

export function stopTerminal(sessionId: string): Promise<void> {
  return invoke<void>("stop_terminal", { sessionId });
}

export function stopAllTerminals(): Promise<void> {
  return invoke<void>("stop_all_terminals");
}

export function listWslDistros(): Promise<string[]> {
  return invoke<string[]>("list_wsl_distros");
}

export function runCommandInNewWindow(commandId: number): Promise<NewWindowResult> {
  return invoke<NewWindowResult>("run_command_in_new_window", { commandId });
}

export function openStickyNote(noteId: number): Promise<void> {
  return invoke<void>("open_sticky_note", { noteId });
}

export function stickyWindowInfo(): Promise<StickyWindowInfo> {
  return invoke<StickyWindowInfo>("sticky_window_info");
}

export function stickyReady(): Promise<void> {
  return invoke<void>("sticky_ready");
}

export function setStickyAlwaysOnTop(pinned: boolean): Promise<void> {
  return invoke<void>("set_sticky_always_on_top", { pinned });
}

export function startStickyDrag(): Promise<void> {
  return invoke<void>("start_sticky_drag");
}

export function startStickyResize(): Promise<void> {
  return getCurrentWindow().startResizeDragging("SouthEast");
}

export function openQuickCapture(): Promise<void> {
  return invoke<void>("open_quick_capture");
}

export function quickCaptureReady(): Promise<void> {
  return invoke<void>("quick_capture_ready");
}

export function hideQuickCapture(): Promise<void> {
  return invoke<void>("hide_quick_capture");
}

export function setStickyWindowTitle(title: string): Promise<void> {
  return invoke<void>("set_sticky_window_title", { title });
}

export function dockStickyWindow(): Promise<void> {
  return invoke<void>("dock_sticky_window");
}

export function closeStickyWindow(): Promise<void> {
  return invoke<void>("close_sticky_window");
}

export function openMainWindow(): Promise<void> {
  return invoke<void>("open_main_window");
}

export function runCommandInMain(commandId: number): Promise<void> {
  return invoke<void>("run_command_in_main", { commandId });
}

export function takePendingCommandRuns(): Promise<number[]> {
  return invoke<number[]>("take_pending_command_runs");
}

export function getUpdateStatus(): Promise<UpdateStatus> {
  return invoke<UpdateStatus>("update_status");
}

export function checkForUpdate(): Promise<UpdateInfo | null> {
  return invoke<UpdateInfo | null>("check_for_update");
}

export function downloadUpdate(
  onEvent: Channel<UpdateDownloadEvent>,
): Promise<UpdateDownloadResult> {
  return invoke<UpdateDownloadResult>("download_update", { onEvent });
}

export function installUpdate(): Promise<void> {
  return invoke<void>("install_update");
}

export function dismissUpdate(): Promise<void> {
  return invoke<void>("dismiss_update");
}
