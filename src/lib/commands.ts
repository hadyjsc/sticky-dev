import { SHELL_CHIPS, SHELL_LABELS, type Command, type CommandKind } from "../types";
import { firstLine } from "./text";

const SHELL_CHIP_MAP: Record<string, string> = SHELL_CHIPS;
const SHELL_LABEL_MAP: Record<string, string> = SHELL_LABELS;

export function appNameFromPath(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  if (trimmed.length === 0) {
    return "Application";
  }
  const segments = trimmed.split(/[\\/]/);
  const base = segments[segments.length - 1] ?? "";
  const name = base.replace(/\.(exe|app|lnk|desktop|bat|cmd|msc)$/i, "");
  if (name.length > 0) {
    return name;
  }
  return base.length > 0 ? base : "Application";
}

export function commandDisplayTitle(
  command: Pick<Command, "title" | "kind" | "commandText" | "appPath">,
): string {
  const title = command.title.trim();
  if (title.length > 0) {
    return title;
  }
  if (command.kind === "app") {
    return appNameFromPath(command.appPath || command.commandText);
  }
  const line = command.commandText
    .split(/\r?\n/)
    .find((item) => item.trim().length > 0)
    ?.trim();
  return line && line.length > 0 ? line : "Command";
}

export function commandSnippet(
  command: Pick<Command, "title" | "kind" | "commandText" | "appPath">,
  maxLength = 48,
): string {
  return firstLine(commandDisplayTitle(command), maxLength);
}

export function shellChipText(shell: string, wslDistro: string, withDistro = false): string {
  if (withDistro && shell === "wsl" && wslDistro.length > 0) {
    return `WSL · ${wslDistro}`;
  }
  return SHELL_CHIP_MAP[shell] ?? shell;
}

export function shellChipTitle(shell: string, wslDistro: string): string {
  if (shell === "wsl" && wslDistro.length > 0) {
    return `WSL · ${wslDistro}`;
  }
  return SHELL_LABEL_MAP[shell] ?? shell;
}

export function isAppKind(kind: CommandKind | undefined): boolean {
  return kind === "app";
}
