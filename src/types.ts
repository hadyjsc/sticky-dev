export type Theme = "dark" | "light" | "contrast";

export const THEME_ORDER: Theme[] = ["dark", "light", "contrast"];

export const THEME_LABELS: Record<Theme, string> = {
  light: "Light",
  dark: "Dark",
  contrast: "High contrast",
};

export function nextTheme(theme: Theme): Theme {
  const index = THEME_ORDER.indexOf(theme);
  return THEME_ORDER[(index + 1) % THEME_ORDER.length];
}

export function isDarkTheme(theme: Theme): boolean {
  return theme !== "light";
}

export type ColorName = "amber" | "sage" | "cobalt" | "rose" | "violet" | "slate";

export const COLOR_NAMES: ColorName[] = ["amber", "sage", "cobalt", "rose", "violet", "slate"];

export const COLOR_LABELS: Record<ColorName, string> = {
  amber: "Amber",
  sage: "Sage",
  cobalt: "Cobalt",
  rose: "Rose",
  violet: "Violet",
  slate: "Slate",
};

export type LightPalette = ColorName;

export const LIGHT_PALETTE_ORDER: LightPalette[] = COLOR_NAMES;

export const LIGHT_PALETTE_LABELS: Record<LightPalette, string> = COLOR_LABELS;

export interface Project {
  id: number;
  name: string;
  color: ColorName;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Note {
  id: number;
  projectId: number;
  title: string;
  color: ColorName;
  pinned: boolean;
  sortOrder: number;
  trustedForCommands: boolean;
  archivedAt: string | null;
  bodyHtml: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TemplateTodo {
  title: string;
  bodyMarkdown: string;
}

export interface TemplateCodeBlock {
  title: string;
  language: string;
  code: string;
}

export interface NoteTemplate {
  id: number;
  name: string;
  title: string;
  bodyHtml: string;
  todos: TemplateTodo[];
  codeBlocks: TemplateCodeBlock[];
  builtin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StickyWindowInfo {
  noteId: number;
  slot: number;
}

export interface TrashedProject {
  id: number;
  name: string;
  color: ColorName;
  deletedAt: string;
  noteCount: number;
}

export interface TrashedNote {
  id: number;
  projectId: number;
  projectName: string;
  title: string;
  color: ColorName;
  deletedAt: string;
}

export interface TrashData {
  projects: TrashedProject[];
  notes: TrashedNote[];
}

export interface BackupSummary {
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  projects: number;
  notes: number;
  todos: number;
  codeBlocks: number;
  attachments: number;
  attachmentFiles: number;
  commands: number;
  commandGroups: number;
  commandRuns: number;
}

export type TodoStatus = "open" | "done";

export interface Todo {
  id: number;
  noteId: number;
  title: string;
  bodyMarkdown: string;
  status: TodoStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  showOnSticky: boolean;
}

export interface CodeBlock {
  id: number;
  noteId: number;
  title: string;
  language: string;
  code: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  showOnSticky: boolean;
}

export type AttachmentMode = "copy" | "link";

export type AttachmentKind = "image" | "pdf" | "markdown" | "code" | "text" | "csv" | "other";

export interface Attachment {
  id: number;
  noteId: number;
  mode: AttachmentMode;
  sourcePath: string;
  storedPath: string | null;
  originalName: string;
  mimeType: string;
  kind: AttachmentKind;
  sizeBytes: number;
  sortOrder: number;
  createdAt: string;
  showOnSticky: boolean;
}

export type ShellKind = "powershell" | "cmd" | "wsl" | "bash" | "zsh";

export type CommandKind = "shell" | "app";

export interface InstalledApp {
  id: string;
  name: string;
  path: string;
  icon: string;
}

export const SHELL_LABELS: Record<ShellKind, string> = {
  powershell: "PowerShell",
  cmd: "Command Prompt",
  wsl: "WSL",
  bash: "Bash",
  zsh: "Zsh",
};

export const SHELL_CHIPS: Record<ShellKind, string> = {
  powershell: "powershell",
  cmd: "cmd",
  wsl: "WSL",
  bash: "bash",
  zsh: "zsh",
};

export interface NewWindowResult {
  launcher: string;
}

export interface WorkspaceChangedEvent {
  origin: string;
  kind: "note" | "todos" | "code" | "attachments" | "commands";
  noteId: number | null;
}

export const SHELL_KINDS: ShellKind[] = ["powershell", "cmd", "wsl", "bash", "zsh"];
export const WINDOWS_SHELLS: ShellKind[] = ["powershell", "cmd", "wsl"];
export const UNIX_SHELLS: ShellKind[] = ["bash", "zsh"];

export function shellOptionsFor(
  availableShells: ShellKind[] | undefined,
  current?: ShellKind,
): ShellKind[] {
  const available =
    availableShells && availableShells.length > 0 ? availableShells : WINDOWS_SHELLS;
  if (current && !available.includes(current)) {
    return [...available, current];
  }
  return available;
}

export interface EnvVar {
  key: string;
  value: string;
}

export interface CommandGroup {
  id: number;
  noteId: number;
  title: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Command {
  id: number;
  noteId: number;
  title: string;
  kind: CommandKind;
  shell: ShellKind | "";
  wslDistro: string;
  cwd: string;
  commandText: string;
  appPath: string;
  appIcon: string;
  envVars: EnvVar[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  showOnSticky: boolean;
  groupId: number | null;
  groupOrder: number;
}

export type RunMode = "tab" | "new-window" | "app";

export type CommandRunStatus = "running" | "completed" | "stopped" | "failed" | "launched";

export interface CommandRun {
  id: number;
  noteId: number;
  commandId: number | null;
  title: string;
  kind: CommandKind;
  shell: ShellKind | "";
  wslDistro: string;
  cwd: string;
  commandText: string;
  appPath: string;
  envVars: EnvVar[];
  runMode: RunMode;
  status: CommandRunStatus;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
}

export interface TerminalOutputEvent {
  sessionId: string;
  dataBase64: string;
}

export interface TerminalExitEvent {
  sessionId: string;
  exitCode: number | null;
  stopped: boolean;
}

export interface Settings {
  terminalFontSize: number;
  terminalScrollback: number;
  defaultShell: ShellKind;
  defaultWorkingFolder: string;
  stickyAlwaysOnTop: boolean;
  globalShortcutEnabled: boolean;
}

export interface UpdateStatus {
  currentVersion: string;
  configured: boolean;
}

export interface UpdateInfo {
  currentVersion: string;
  version: string;
  notes: string | null;
}

export interface UpdateDownloadResult {
  version: string;
  sizeBytes: number;
}

export type UpdateDownloadEvent =
  | { event: "started" }
  | { event: "progress"; data: { downloaded: number; total: number | null } }
  | { event: "verifying" };

export const DEFAULT_SETTINGS: Settings = {
  terminalFontSize: 12,
  terminalScrollback: 5000,
  defaultShell: "powershell",
  defaultWorkingFolder: "",
  stickyAlwaysOnTop: true,
  globalShortcutEnabled: false,
};

export interface WorkspaceData {
  projects: Project[];
  notes: Note[];
  todos: Todo[];
  codeBlocks: CodeBlock[];
  attachments: Attachment[];
  commands: Command[];
  commandGroups: CommandGroup[];
  templates: NoteTemplate[];
  settings: Settings;
  availableShells: ShellKind[];
}

export const CODE_LANGUAGES: { value: string; label: string }[] = [
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "bash", label: "Bash" },
  { value: "powershell", label: "PowerShell" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "rust", label: "Rust" },
  { value: "python", label: "Python" },
  { value: "markdown", label: "Markdown" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "yaml", label: "YAML" },
  { value: "toml", label: "TOML" },
  { value: "csharp", label: "C#" },
  { value: "cpp", label: "C++" },
  { value: "java", label: "Java" },
  { value: "go", label: "Go" },
  { value: "dockerfile", label: "Dockerfile" },
  { value: "text", label: "Plain text" },
];
