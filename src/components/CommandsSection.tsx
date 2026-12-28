import { open } from "@tauri-apps/plugin-dialog";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { useReorder, type ReorderDropProps, type ReorderHandleProps } from "../hooks/useReorder";
import * as api from "../lib/api";
import { runSequence } from "../lib/commandSequence";
import {
  appNameFromPath,
  commandDisplayTitle,
  isAppKind,
  shellChipText,
  shellChipTitle,
} from "../lib/commands";
import {
  MAX_ENV_KEY_CHARS,
  MAX_ENV_VALUE_CHARS,
  MAX_ENV_VARS,
  validateEnvVars,
} from "../lib/envVars";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { IS_MAC, IS_WINDOWS, isModKey } from "../lib/shortcuts";
import { firstLine, formatCount } from "../lib/text";
import { useTerminal } from "../state/terminal";
import { useWorkspace } from "../state/workspace";
import {
  SHELL_LABELS,
  shellOptionsFor,
  type Command,
  type CommandGroup,
  type CommandKind,
  type EnvVar,
  type InstalledApp,
  type Note,
  type RunMode,
  type ShellKind,
} from "../types";
import { CommandHistoryDialog } from "./CommandHistoryDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { RunCommandDialog } from "./RunCommandDialog";
import { RunCommandGroupDialog } from "./RunCommandGroupDialog";
import { StickyVisibilityToggle } from "./StickyVisibilityToggle";

interface CommandsSectionProps {
  note: Note;
}

interface RunSplitButtonProps {
  label: string;
  kind: "command" | "group";
  launching: boolean;
  launchingLabel?: string;
  disabled?: boolean;
  launch?: boolean;
  onRun: (mode: RunMode) => void;
}

function shellChipClass(shell: string): string {
  return shell === "wsl"
    ? "bg-secondary-container text-on-surface"
    : "bg-primary-container text-on-primary-container";
}

function commandSnippetOf(command: Command): string {
  return firstLine(commandDisplayTitle(command), 48);
}

function groupProgressLabel(
  mode: RunMode,
  progress: { index: number; total: number } | null,
): string {
  if (!progress) {
    return mode === "new-window" ? "Opening group…" : "Starting group…";
  }
  return mode === "new-window"
    ? `Opening ${progress.index + 1} of ${progress.total}…`
    : `Starting ${progress.index + 1} of ${progress.total}…`;
}

function groupSuccessNotice(group: CommandGroup, steps: Command[], mode: RunMode): string {
  const title = group.title.trim() || "group";
  const appCount = steps.filter((command) => isAppKind(command.kind)).length;
  const shellCount = steps.length - appCount;
  if (shellCount === 0) {
    return `Launched ${formatCount(appCount, "application")} for ${title} in order.`;
  }
  if (appCount > 0) {
    return `Ran ${formatCount(steps.length, "step")} for ${title} in order.`;
  }
  return mode === "new-window"
    ? `Opened ${formatCount(steps.length, "new window")} for ${title} in order.`
    : `Opened ${formatCount(steps.length, "terminal tab")} for ${title} in order.`;
}

function RunSplitButton({
  label,
  kind,
  launching,
  launchingLabel,
  disabled = false,
  launch = false,
  onRun,
}: RunSplitButtonProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openFocusRef = useRef<"first" | "last">("first");
  const toggleId = useId();
  const menuId = useId();
  const noun = kind === "group" ? "command group" : "command";
  const isDisabled = launching || disabled;

  const closeMenu = useCallback((focusToggle: boolean) => {
    setOpen(false);
    if (focusToggle) {
      toggleRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback((focus: "first" | "last") => {
    openFocusRef.current = focus;
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      const index = openFocusRef.current === "last" ? 1 : 0;
      itemRefs.current[index]?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (launching || disabled) {
      setOpen(false);
    }
  }, [launching, disabled]);

  if (launch) {
    return (
      <div ref={rootRef} className="run-split">
        <button
          ref={mainRef}
          type="button"
          className="run-main run-single"
          onClick={() => onRun("app")}
          disabled={isDisabled}
          aria-label={`Launch application ${label}`}
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            launch
          </span>
          <span>{launching ? (launchingLabel ?? "Launching…") : "Launch"}</span>
        </button>
      </div>
    );
  }

  function choose(mode: RunMode) {
    setOpen(false);
    mainRef.current?.focus();
    onRun(mode);
  }

  function handleMenuItemKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const count = 2;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      itemRefs.current[(index + 1) % count]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      itemRefs.current[(index - 1 + count) % count]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      itemRefs.current[count - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="run-split">
      <button
        ref={mainRef}
        type="button"
        className="run-main"
        onClick={() => {
          if (open) {
            setOpen(false);
          }
          onRun("tab");
        }}
        disabled={isDisabled}
        aria-label={`Run ${noun} ${label} in terminal dock`}
      >
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
          {kind === "group" ? "playlist_play" : "play_arrow"}
        </span>
        <span>{launching ? (launchingLabel ?? "Starting…") : "Run"}</span>
      </button>
      <button
        ref={toggleRef}
        id={toggleId}
        type="button"
        className="run-toggle"
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            openMenu("first");
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            openMenu("first");
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            openMenu("last");
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            closeMenu(false);
          }
        }}
        disabled={isDisabled}
        aria-label={`Run options for ${noun} ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title="More run options"
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
          arrow_drop_down
        </span>
      </button>
      {open ? (
        <div id={menuId} role="menu" aria-labelledby={toggleId} className="run-menu">
          <button
            ref={(node) => {
              itemRefs.current[0] = node;
            }}
            type="button"
            role="menuitem"
            className="run-menu-item"
            onClick={() => choose("tab")}
            onKeyDown={(event) => handleMenuItemKeyDown(event, 0)}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              terminal
            </span>
            <span>{kind === "group" ? "Run group in terminal tab" : "Run in terminal tab"}</span>
          </button>
          <button
            ref={(node) => {
              itemRefs.current[1] = node;
            }}
            type="button"
            role="menuitem"
            className="run-menu-item"
            onClick={() => choose("new-window")}
            onKeyDown={(event) => handleMenuItemKeyDown(event, 1)}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              open_in_new
            </span>
            <span>{kind === "group" ? "Run group in new window" : "Run in new window"}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface CommandItemProps {
  command: Command;
  step?: number;
  dragHandleProps: ReorderHandleProps;
  dropProps: ReorderDropProps;
  dragging: boolean;
  dropTarget: boolean;
  launching: boolean;
  runDisabled: boolean;
  visibilityBusy: boolean;
  onRun: (command: Command, mode: RunMode) => void;
  onEdit: (command: Command) => void;
  onDelete: (command: Command) => void;
  onToggleVisibility: (command: Command) => void;
}

function CommandItem({
  command,
  step,
  dragHandleProps,
  dropProps,
  dragging,
  dropTarget,
  launching,
  runDisabled,
  visibilityBusy,
  onRun,
  onEdit,
  onDelete,
  onToggleVisibility,
}: CommandItemProps) {
  const commandTitle = command.title.trim();
  const commandSnippet = commandSnippetOf(command);
  const app = isAppKind(command.kind);
  const displayName = commandDisplayTitle(command);
  const chipTitle = app ? "Application" : shellChipTitle(command.shell, command.wslDistro);
  const Tag = step === undefined ? "article" : "li";

  return (
    <Tag
      {...dropProps}
      className={`flex flex-wrap items-center justify-between gap-md transition-colors duration-100 ease-out ${
        step === undefined
          ? `rounded-md border bg-surface-container p-sm ${
              dropTarget
                ? "border-primary ring-2 ring-primary ring-offset-2 ring-offset-background"
                : "border-outline-variant"
            }`
          : `py-xs ${
              dropTarget
                ? "rounded-sm ring-2 ring-primary ring-offset-2 ring-offset-background"
                : ""
            }`
      } ${dragging ? "opacity-60" : ""}`}
    >
      <div className={`flex min-w-0 flex-1 ${step !== undefined ? "items-start gap-sm" : ""}`}>
        {step !== undefined ? (
          <span
            aria-hidden="true"
            className="mt-0.5 w-4 shrink-0 text-right font-mono text-mono-sm text-on-surface-variant tabular-nums"
          >
            {step}.
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          {commandTitle.length > 0 || app ? (
            <div className="flex min-w-0 items-center gap-xs">
              {app ? (
                command.appIcon ? (
                  <img
                    src={command.appIcon}
                    alt=""
                    width={20}
                    height={20}
                    className="h-5 w-5 shrink-0 rounded-sm object-contain"
                  />
                ) : (
                  <span
                    className="material-symbols-outlined shrink-0 text-[20px] text-on-surface-variant"
                    aria-hidden="true"
                  >
                    apps
                  </span>
                )
              ) : null}
              <h4 className="min-w-0 truncate text-title-sm text-on-surface" title={displayName}>
                {displayName}
              </h4>
            </div>
          ) : null}
          <div
            className={`flex flex-wrap items-center gap-xs ${
              commandTitle.length > 0 || app ? "mt-xs" : ""
            }`}
          >
            {app ? (
              <span
                title={chipTitle}
                className="rounded-sm bg-secondary-container px-xs py-0.5 font-mono text-mono-sm text-on-surface"
              >
                app
              </span>
            ) : (
              <span
                title={chipTitle}
                className={`rounded-sm px-xs py-0.5 font-mono text-mono-sm ${shellChipClass(command.shell)}`}
              >
                {shellChipText(command.shell, command.wslDistro)}
              </span>
            )}
            {app ? (
              <span className="inline-flex min-w-0 items-center gap-1 text-on-surface-variant">
                <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                  apps
                </span>
                <span className="truncate font-mono text-mono-sm" title={command.appPath}>
                  {command.appPath}
                </span>
              </span>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-1 text-on-surface-variant">
                <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                  folder
                </span>
                <span className="truncate font-mono text-mono-sm" title={command.cwd}>
                  {command.cwd}
                </span>
              </span>
            )}
            {command.envVars.length > 0 ? (
              <span
                className="inline-flex items-center gap-1 text-label-sm text-on-surface-variant"
                title={command.envVars.map((item) => item.key).join(", ")}
              >
                <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                  variable_add
                </span>
                {formatCount(command.envVars.length, "env var")}
              </span>
            ) : null}
          </div>
          {app ? null : (
            <code
              className="mt-xs block truncate font-mono text-mono-md text-on-surface"
              title={command.commandText}
            >
              {command.commandText.replace(/\s+/g, " ")}
            </code>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-xs">
        <button {...dragHandleProps} className="icon-btn cursor-grab active:cursor-grabbing">
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            drag_indicator
          </span>
        </button>
        <StickyVisibilityToggle
          visible={command.showOnSticky}
          itemName={`command ${commandSnippet}`}
          onToggle={() => onToggleVisibility(command)}
          disabled={visibilityBusy}
        />
        <button
          type="button"
          className="icon-btn"
          onClick={() => onEdit(command)}
          aria-label={`Edit command ${commandSnippet}`}
          title="Edit command"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            edit
          </span>
        </button>
        <button
          type="button"
          className="icon-btn hover:text-error"
          onClick={() => onDelete(command)}
          aria-label={`Delete command ${commandSnippet}`}
          title="Delete command"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            delete
          </span>
        </button>
        <RunSplitButton
          label={commandSnippet}
          kind="command"
          launching={launching}
          disabled={runDisabled}
          launch={app}
          onRun={(mode) => onRun(command, mode)}
        />
      </div>
    </Tag>
  );
}

interface CommandGroupCardProps {
  group: CommandGroup;
  commands: Command[];
  ungroupedCommands: Command[];
  launching: boolean;
  launchingLabel?: string;
  runDisabled: boolean;
  launchingId: number | null;
  launchingGroupId: number | null;
  visibilityBusyId: number | null;
  reorderGroupCommands: (groupId: number, orderedIds: number[]) => Promise<void>;
  onRunGroup: (group: CommandGroup, commands: Command[], mode: RunMode) => void;
  onRenameGroup: (group: CommandGroup) => void;
  onDeleteGroup: (group: CommandGroup) => void;
  onAddCommandToGroup: (commandId: number, groupId: number) => void;
  onRunCommand: (command: Command, mode: RunMode) => void;
  onEditCommand: (command: Command) => void;
  onDeleteCommand: (command: Command) => void;
  onToggleVisibility: (command: Command) => void;
}

function CommandGroupCard({
  group,
  commands,
  ungroupedCommands,
  launching,
  launchingLabel,
  runDisabled,
  launchingId,
  launchingGroupId,
  visibilityBusyId,
  reorderGroupCommands,
  onRunGroup,
  onRenameGroup,
  onDeleteGroup,
  onAddCommandToGroup,
  onRunCommand,
  onEditCommand,
  onDeleteCommand,
  onToggleVisibility,
}: CommandGroupCardProps) {
  const headingId = useId();
  const bodyId = useId();
  const [expanded, setExpanded] = useState(true);
  const reorder = useReorder({
    items: commands,
    nameOf: commandSnippetOf,
    noun: "group step",
    apply: (ids) => reorderGroupCommands(group.id, ids),
  });
  const groupTitle = group.title.trim() || "Command group";
  const groupHasApp = commands.some((command) => isAppKind(command.kind));
  const allApps = commands.length > 0 && commands.every((command) => isAppKind(command.kind));
  const groupSubtitle =
    commands.length === 0
      ? "No steps yet"
      : allApps
        ? `${formatCount(commands.length, "step")}, one application at a time`
        : groupHasApp
          ? `${formatCount(commands.length, "step")}, in order`
          : `${formatCount(commands.length, "step")}, one terminal at a time`;

  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-sm rounded-md border border-outline-variant bg-surface-container-low p-sm"
    >
      <header className="flex flex-wrap items-start justify-between gap-sm">
        <div className="flex min-w-0 items-start gap-xs">
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-controls={bodyId}
            aria-label={expanded ? `Collapse group ${groupTitle}` : `Expand group ${groupTitle}`}
            title={expanded ? "Collapse group" : "Expand group"}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              {expanded ? "expand_less" : "expand_more"}
            </span>
          </button>
          <span
            className="material-symbols-outlined mt-0.5 text-[18px] text-primary"
            aria-hidden="true"
          >
            playlist_play
          </span>
          <div className="min-w-0">
            <h4
              id={headingId}
              className="truncate text-title-sm font-headline text-on-surface"
              title={groupTitle}
            >
              {groupTitle}
            </h4>
            <p className="text-label-sm text-on-surface-variant">{groupSubtitle}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-xs">
          <button
            type="button"
            className="icon-btn"
            onClick={() => onRenameGroup(group)}
            aria-label={`Rename group ${groupTitle}`}
            title="Rename group"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              edit
            </span>
          </button>
          <button
            type="button"
            className="icon-btn hover:text-error"
            onClick={() => onDeleteGroup(group)}
            aria-label={`Delete group ${groupTitle}`}
            title="Delete group"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              delete
            </span>
          </button>
          <RunSplitButton
            label={groupTitle}
            kind="group"
            launching={launching}
            launchingLabel={launchingLabel}
            disabled={runDisabled || commands.length === 0}
            launch={allApps}
            onRun={(mode) => onRunGroup(group, commands, mode)}
          />
        </div>
      </header>

      <div id={bodyId} hidden={!expanded} className="flex flex-col gap-sm">
        {commands.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant">
            No commands in this group yet. Add a saved command below, or choose this group when you
            add a command.
          </p>
        ) : (
          <ol
            aria-label={`Steps in ${groupTitle}`}
            className="flex flex-col divide-y divide-outline-variant"
          >
            {commands.map((command, index) => (
              <CommandItem
                key={command.id}
                command={command}
                step={index + 1}
                dragHandleProps={reorder.dragHandleProps(command)}
                dropProps={reorder.dropProps(command)}
                dragging={reorder.isDragging(command)}
                dropTarget={reorder.isDropTarget(command)}
                launching={launchingId === command.id}
                runDisabled={launchingGroupId !== null || launchingId !== null}
                visibilityBusy={visibilityBusyId === command.id}
                onRun={onRunCommand}
                onEdit={onEditCommand}
                onDelete={onDeleteCommand}
                onToggleVisibility={onToggleVisibility}
              />
            ))}
          </ol>
        )}

        <label className="flex flex-wrap items-center gap-xs text-label-md text-on-surface-variant">
          <span>Add existing command</span>
          <select
            aria-label={`Add existing command to group ${groupTitle}`}
            value=""
            onChange={(event) => {
              const commandId = Number(event.target.value);
              if (commandId > 0) {
                onAddCommandToGroup(commandId, group.id);
              }
            }}
            disabled={ungroupedCommands.length === 0}
            className="field max-w-[280px]"
          >
            <option value="">
              {ungroupedCommands.length === 0 ? "No ungrouped commands" : "Choose a command…"}
            </option>
            {ungroupedCommands.map((command) => (
              <option key={command.id} value={command.id}>
                {commandSnippetOf(command)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </article>
  );
}

interface RunRequest {
  command: Command;
  mode: RunMode;
}

interface GroupRunRequest {
  group: CommandGroup;
  commands: Command[];
  mode: RunMode;
}

interface GroupProgress {
  index: number;
  total: number;
  mode: RunMode;
}

export function CommandsSection({ note }: CommandsSectionProps) {
  const {
    commands,
    commandGroups,
    settings,
    availableShells,
    createCommand,
    updateCommand,
    deleteCommand,
    reorderCommands,
    createCommandGroup,
    updateCommandGroup,
    deleteCommandGroup,
    setCommandGroup,
    reorderGroupCommands,
    updateNote,
  } = useWorkspace();
  const { runCommandInTab } = useTerminal();

  const noteCommands = commands
    .filter((command) => command.noteId === note.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const noteGroups = commandGroups
    .filter((group) => group.noteId === note.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const groupIds = new Set(noteGroups.map((group) => group.id));
  const isGrouped = (command: Command) => command.groupId !== null && groupIds.has(command.groupId);
  const ungroupedCommands = noteCommands.filter((command) => !isGrouped(command));
  const groupCommands = (groupId: number) =>
    noteCommands
      .filter((command) => command.groupId === groupId)
      .sort((a, b) => a.groupOrder - b.groupOrder || a.id - b.id);

  const reorder = useReorder({
    items: ungroupedCommands,
    nameOf: commandSnippetOf,
    noun: "command",
    apply: (orderedIds) => {
      let nextIndex = 0;
      const combined = noteCommands.map((command) => {
        if (isGrouped(command)) {
          return command.id;
        }
        const nextId = orderedIds[nextIndex];
        nextIndex += 1;
        return nextId;
      });
      return reorderCommands(note.id, combined);
    },
  });

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [kind, setKind] = useState<CommandKind>("shell");
  const [title, setTitle] = useState("");
  const [shell, setShell] = useState<ShellKind>("powershell");
  const shellOptions = shellOptionsFor(availableShells, shell);
  const folderPlaceholder = availableShells.includes("powershell")
    ? "C:\\Users\\you\\projects\\app"
    : "/home/you/projects/app";
  const [wslDistro, setWslDistro] = useState("");
  const [cwd, setCwd] = useState("");
  const [commandText, setCommandText] = useState("");
  const [appPath, setAppPath] = useState("");
  const [appIcon, setAppIcon] = useState("");
  const [appName, setAppName] = useState("");
  const [envVarsDraft, setEnvVarsDraft] = useState<EnvVar[]>([]);
  const [groupIdDraft, setGroupIdDraft] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [browsingApp, setBrowsingApp] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [appStatus, setAppStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [appError, setAppError] = useState<string | null>(null);
  const [appRefresh, setAppRefresh] = useState(0);
  const [appQuery, setAppQuery] = useState("");

  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupFormError, setGroupFormError] = useState<string | null>(null);
  const [groupSaving, setGroupSaving] = useState(false);

  const [distros, setDistros] = useState<string[]>([]);
  const [distroStatus, setDistroStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [distroError, setDistroError] = useState<string | null>(null);
  const [distroReloadKey, setDistroReloadKey] = useState(0);

  const [deleteTarget, setDeleteTarget] = useState<Command | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [groupDeleteTarget, setGroupDeleteTarget] = useState<CommandGroup | null>(null);
  const [groupDeleting, setGroupDeleting] = useState(false);
  const [groupDeleteError, setGroupDeleteError] = useState<string | null>(null);

  const [runTarget, setRunTarget] = useState<RunRequest | null>(null);
  const [runTrust, setRunTrust] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<number | null>(null);
  const [visibilityBusyId, setVisibilityBusyId] = useState<number | null>(null);

  const [groupRunTarget, setGroupRunTarget] = useState<GroupRunRequest | null>(null);
  const [groupRunTrust, setGroupRunTrust] = useState(false);
  const [groupRunBusy, setGroupRunBusy] = useState(false);
  const [groupRunProgress, setGroupRunProgress] = useState<GroupProgress | null>(null);
  const [launchingGroupId, setLaunchingGroupId] = useState<number | null>(null);

  useEffect(() => {
    if (!formOpen || shell !== "wsl") {
      return;
    }
    let cancelled = false;
    setDistroStatus("loading");
    setDistroError(null);
    api
      .listWslDistros()
      .then((list) => {
        if (cancelled) {
          return;
        }
        setDistros(list);
        setDistroStatus("ready");
        setWslDistro((current) => current || list[0] || "");
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setDistroStatus("error");
        setDistroError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [formOpen, shell, distroReloadKey]);

  useEffect(() => {
    if (!formOpen || kind !== "app") {
      return;
    }
    let cancelled = false;
    setAppStatus("loading");
    setAppError(null);
    api
      .listInstalledApps(appRefresh > 0)
      .then((list) => {
        if (cancelled) {
          return;
        }
        setInstalledApps(list);
        setAppStatus("ready");
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setAppStatus("error");
        setAppError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [formOpen, kind, appRefresh]);

  function openNewForm() {
    const available = shellOptionsFor(availableShells);
    setEditingId(null);
    setKind("shell");
    setTitle("");
    setShell(available.includes(settings.defaultShell) ? settings.defaultShell : available[0]);
    setWslDistro("");
    setCwd(settings.defaultWorkingFolder);
    setCommandText("");
    setAppPath("");
    setAppIcon("");
    setAppName("");
    setEnvVarsDraft([]);
    setGroupIdDraft(null);
    setFormError(null);
    setDistroStatus("idle");
    setDistroError(null);
    setAppQuery("");
    setAppStatus("idle");
    setAppError(null);
    setFormOpen(true);
  }

  function openEditForm(command: Command) {
    setEditingId(command.id);
    setKind(command.kind);
    setTitle(command.title);
    setShell(command.shell === "" ? "powershell" : command.shell);
    setWslDistro(command.wslDistro);
    setCwd(command.cwd);
    setCommandText(command.commandText);
    setAppPath(command.appPath);
    setAppIcon(command.appIcon);
    setAppName(command.appPath.trim().length > 0 ? appNameFromPath(command.appPath) : "");
    setEnvVarsDraft(command.envVars.map((item) => ({ ...item })));
    setGroupIdDraft(
      command.groupId !== null && groupIds.has(command.groupId) ? command.groupId : null,
    );
    setFormError(null);
    setAppQuery("");
    setAppStatus("idle");
    setAppError(null);
    setFormOpen(true);
  }

  function openNewGroupForm() {
    setEditingGroupId(null);
    setGroupTitle("");
    setGroupFormError(null);
    setGroupFormOpen(true);
  }

  function openRenameGroup(group: CommandGroup) {
    setEditingGroupId(group.id);
    setGroupTitle(group.title);
    setGroupFormError(null);
    setGroupFormOpen(true);
  }

  function closeGroupForm() {
    setGroupFormOpen(false);
    setEditingGroupId(null);
    setGroupFormError(null);
  }

  function addEnvRow() {
    setEnvVarsDraft((previous) =>
      previous.length >= MAX_ENV_VARS ? previous : [...previous, { key: "", value: "" }],
    );
  }

  function updateEnvRow(index: number, patch: Partial<EnvVar>) {
    setEnvVarsDraft((previous) =>
      previous.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  }

  function removeEnvRow(index: number) {
    setEnvVarsDraft((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
  }

  async function browseApp() {
    if (saving || browsingApp) {
      return;
    }
    setBrowsingApp(true);
    setFormError(null);
    try {
      const selected = await open({
        directory: false,
        multiple: false,
        title: "Choose an application",
        ...(appPath.trim().length > 0 ? { defaultPath: appPath.trim() } : {}),
        filters: IS_MAC
          ? [{ name: "Applications", extensions: ["app"] }]
          : IS_WINDOWS
            ? [{ name: "Applications", extensions: ["exe", "lnk", "bat", "cmd", "msc"] }]
            : [{ name: "Applications", extensions: ["desktop"] }],
      });
      if (typeof selected !== "string" || selected.length === 0) {
        return;
      }
      const inspected = await api.inspectApp(selected);
      setAppPath(inspected.path);
      setAppIcon(inspected.icon);
      setAppName(inspected.name);
    } catch (error) {
      setFormError(`Could not open the application picker: ${errorMessage(error)}`);
    } finally {
      setBrowsingApp(false);
    }
  }

  async function browseFolder() {
    if (saving || browsingFolder) {
      return;
    }
    setBrowsingFolder(true);
    setFormError(null);
    try {
      const initial = cwd.trim();
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Choose working folder",
        ...(initial.length > 0 ? { defaultPath: initial } : {}),
      });
      if (typeof selected === "string" && selected.length > 0) {
        setCwd(selected);
      }
    } catch (error) {
      setFormError(`Could not open the folder picker: ${errorMessage(error)}`);
    } finally {
      setBrowsingFolder(false);
    }
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setGroupIdDraft(null);
    setFormError(null);
  }

  async function handleGroupSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (groupSaving) {
      return;
    }
    const trimmed = groupTitle.trim();
    if (trimmed.length === 0) {
      setGroupFormError("Group name cannot be empty.");
      return;
    }
    setGroupSaving(true);
    setGroupFormError(null);
    try {
      if (editingGroupId !== null) {
        await updateCommandGroup(editingGroupId, trimmed);
        showNotice("Group updated.");
      } else {
        await createCommandGroup(note.id, trimmed);
        showNotice("Group created.");
      }
      closeGroupForm();
    } catch (error) {
      setGroupFormError(errorMessage(error));
    } finally {
      setGroupSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const trimmedTitle = title.trim();
    const trimmedCwd = cwd.trim();
    const trimmedCommand = commandText.trim();
    const trimmedDistro = wslDistro.trim();
    const trimmedAppPath = appPath.trim();
    if (kind === "app") {
      if (trimmedAppPath.length === 0) {
        setFormError("Choose an installed application first.");
        return;
      }
    } else {
      if (trimmedCwd.length === 0) {
        setFormError("Working folder cannot be empty.");
        return;
      }
      if (shell === "wsl" && trimmedDistro.length === 0) {
        setFormError(
          distroStatus === "loading"
            ? "Waiting for WSL distributions to load."
            : "Choose a WSL distribution.",
        );
        return;
      }
      if (trimmedCommand.length === 0) {
        setFormError("Command cannot be empty.");
        return;
      }
    }
    const envVars = envVarsDraft.map((item) => ({ key: item.key.trim(), value: item.value }));
    const envError = validateEnvVars(envVars);
    if (envError) {
      setFormError(envError);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const input =
        kind === "app"
          ? {
              title: trimmedTitle,
              kind: "app" as const,
              shell: "" as const,
              wslDistro: "",
              cwd: "",
              commandText: trimmedAppPath,
              appPath: trimmedAppPath,
              appIcon,
              envVars,
            }
          : {
              title: trimmedTitle,
              kind: "shell" as const,
              shell,
              wslDistro: shell === "wsl" ? trimmedDistro : "",
              cwd: trimmedCwd,
              commandText: trimmedCommand,
              appPath: "",
              appIcon: "",
              envVars,
            };
      if (editingId !== null) {
        const updated = await updateCommand(editingId, input);
        if ((updated.groupId ?? null) !== groupIdDraft) {
          await setCommandGroup(editingId, groupIdDraft);
        }
        showNotice(kind === "app" ? "Application updated." : "Command updated.");
      } else {
        const created = await createCommand(note.id, input);
        if (groupIdDraft !== null) {
          await setCommandGroup(created.id, groupIdDraft);
        }
        showNotice(kind === "app" ? "Application added." : "Command added.");
      }
      closeForm();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function assignCommandToGroup(commandId: number, groupId: number) {
    try {
      await setCommandGroup(commandId, groupId);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    const targetId = deleteTarget.id;
    try {
      await deleteCommand(targetId);
      setEditingId((current) => (current === targetId ? null : current));
      setRunTarget((current) => (current?.command.id === targetId ? null : current));
      setDeleteTarget(null);
      showNotice("Command deleted and its terminal tab stopped.");
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  async function confirmDeleteGroup() {
    if (!groupDeleteTarget) {
      return;
    }
    setGroupDeleting(true);
    setGroupDeleteError(null);
    const targetId = groupDeleteTarget.id;
    try {
      await deleteCommandGroup(targetId);
      if (editingGroupId === targetId) {
        closeGroupForm();
      }
      if (groupIdDraft === targetId) {
        setGroupIdDraft(null);
      }
      setGroupRunTarget((current) => (current?.group.id === targetId ? null : current));
      setGroupDeleteTarget(null);
      showNotice("Command group deleted. Its commands are now ungrouped.");
    } catch (error) {
      setGroupDeleteError(errorMessage(error));
    } finally {
      setGroupDeleting(false);
    }
  }

  async function executeRun(command: Command, mode: RunMode, announce = true): Promise<void> {
    if (isAppKind(command.kind)) {
      await api.runAppCommand(command.id);
      if (announce) {
        showNotice(`Launched ${commandDisplayTitle(command)}.`);
      }
      return;
    }
    if (mode === "new-window") {
      const result = await api.runCommandInNewWindow(command.id);
      if (announce) {
        showNotice(
          result.launcher === "windows-terminal"
            ? "Command opened in a new Windows Terminal window."
            : "Command opened in a new console window.",
        );
      }
      return;
    }
    await runCommandInTab(command);
  }

  function isLaunching(): boolean {
    return launchingId !== null || launchingGroupId !== null;
  }

  async function handleDirectRun(command: Command, mode: RunMode) {
    if (isLaunching()) {
      return;
    }
    setLaunchingId(command.id);
    try {
      await executeRun(command, mode);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setLaunchingId(null);
    }
  }

  function requestRun(command: Command, mode: RunMode) {
    if (isLaunching()) {
      return;
    }
    if (note.trustedForCommands) {
      void handleDirectRun(command, mode);
      return;
    }
    setRunError(null);
    setRunTrust(false);
    setRunTarget({ command, mode });
  }

  async function confirmRun() {
    if (!runTarget || runBusy) {
      return;
    }
    const target = runTarget;
    const trustAfter = runTrust;
    setRunBusy(true);
    setRunError(null);
    try {
      await executeRun(target.command, target.mode);
      if (trustAfter && !note.trustedForCommands) {
        updateNote(note.id, { trustedForCommands: true }, true);
        showNotice("Note trusted for commands. Run skips the dialog from now on.");
      }
      setRunTarget(null);
      setRunTrust(false);
    } catch (error) {
      setRunError(errorMessage(error));
    } finally {
      setRunBusy(false);
    }
  }

  async function executeGroupRun(steps: Command[], mode: RunMode): Promise<void> {
    const outcome = await runSequence(
      steps,
      (command) => executeRun(command, mode, false),
      (index) => setGroupRunProgress({ index, total: steps.length, mode }),
    );
    if (!outcome.ok) {
      const failed = steps[outcome.failedIndex];
      throw new Error(
        `Step ${outcome.failedIndex + 1} of ${steps.length} (${commandSnippetOf(failed)}) failed: ${errorMessage(outcome.error)}`,
      );
    }
  }

  async function handleDirectGroupRun(group: CommandGroup, steps: Command[], mode: RunMode) {
    if (isLaunching() || steps.length === 0) {
      return;
    }
    setGroupRunProgress(null);
    setLaunchingGroupId(group.id);
    try {
      await executeGroupRun(steps, mode);
      showNotice(groupSuccessNotice(group, steps, mode));
    } catch (error) {
      showNotice(errorMessage(error), 7000);
    } finally {
      setLaunchingGroupId(null);
      setGroupRunProgress(null);
    }
  }

  function requestGroupRun(group: CommandGroup, steps: Command[], mode: RunMode) {
    if (isLaunching() || steps.length === 0) {
      return;
    }
    if (note.trustedForCommands) {
      void handleDirectGroupRun(group, steps, mode);
      return;
    }
    setGroupRunTrust(false);
    setGroupRunProgress(null);
    setGroupRunTarget({ group, commands: steps, mode });
  }

  async function confirmGroupRun() {
    if (!groupRunTarget || groupRunBusy) {
      return;
    }
    const target = groupRunTarget;
    const trustAfter = groupRunTrust;
    setGroupRunBusy(true);
    setGroupRunProgress(null);
    try {
      await executeGroupRun(target.commands, target.mode);
      setGroupRunTarget(null);
      setGroupRunTrust(false);
      if (trustAfter && !note.trustedForCommands) {
        updateNote(note.id, { trustedForCommands: true }, true);
        showNotice("Note trusted for commands. Run skips the dialog from now on.");
      } else {
        showNotice(groupSuccessNotice(target.group, target.commands, target.mode));
      }
    } catch (error) {
      setGroupRunTarget(null);
      setGroupRunTrust(false);
      showNotice(errorMessage(error), 7000);
    } finally {
      setGroupRunBusy(false);
      setGroupRunProgress(null);
    }
  }

  function revokeTrust() {
    updateNote(note.id, { trustedForCommands: false }, true);
    showNotice("Trust revoked. The confirmation dialog returns for this note.");
  }

  async function toggleVisibility(command: Command) {
    if (visibilityBusyId !== null) {
      return;
    }
    setVisibilityBusyId(command.id);
    try {
      await updateCommand(command.id, { showOnSticky: !command.showOnSticky });
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setVisibilityBusyId(null);
    }
  }

  const distroChoices = [...distros];
  if (wslDistro && !distroChoices.includes(wslDistro)) {
    distroChoices.unshift(wslDistro);
  }
  const appQueryTrimmed = appQuery.trim().toLowerCase();
  const filteredApps =
    appQueryTrimmed.length === 0
      ? installedApps
      : installedApps.filter(
          (app) =>
            app.name.toLowerCase().includes(appQueryTrimmed) ||
            app.path.toLowerCase().includes(appQueryTrimmed),
        );
  const selectedAppListed = installedApps.some((app) => app.path === appPath);
  const launching = isLaunching();
  const groupBusyLabel = groupProgressLabel(groupRunTarget?.mode ?? "tab", groupRunProgress);

  return (
    <section aria-labelledby="commands-heading" className="flex flex-col gap-sm">
      <div className="flex flex-wrap items-start justify-between gap-sm">
        <div className="min-w-0">
          <h3 id="commands-heading" className="text-title-md font-headline text-on-surface">
            Commands
          </h3>
          <p className="text-label-sm text-on-surface-variant">
            Run commands and open installed applications alone or in ordered groups
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-xs">
          <button type="button" className="btn btn-secondary" onClick={() => setHistoryOpen(true)}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              history
            </span>
            History
          </button>
          <button type="button" className="btn btn-secondary" onClick={openNewGroupForm}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              playlist_add
            </span>
            New group
          </button>
          <button type="button" className="btn btn-secondary" onClick={openNewForm}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add
            </span>
            Add command
          </button>
        </div>
      </div>

      {note.trustedForCommands ? (
        <div className="flex items-center justify-between gap-sm rounded-md border border-outline-variant bg-surface-container-low px-sm py-xs">
          <span className="flex min-w-0 items-center gap-xs text-body-sm text-on-surface-variant">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              verified_user
            </span>
            <span className="min-w-0">
              This note is trusted for commands. Run skips the confirmation dialog.
            </span>
          </span>
          <button type="button" className="btn btn-ghost shrink-0" onClick={revokeTrust}>
            Revoke trust
          </button>
        </div>
      ) : null}

      {groupFormOpen ? (
        <form
          onSubmit={(event) => void handleGroupSubmit(event)}
          className="flex flex-col gap-sm rounded-md border border-outline-variant bg-surface-container-low p-md"
        >
          <h4 className="text-title-sm font-headline text-on-surface">
            {editingGroupId !== null ? "Rename group" : "New command group"}
          </h4>
          <div className="flex flex-col gap-xs">
            <label htmlFor="command-group-title" className="text-label-md text-on-surface-variant">
              Group name
            </label>
            <input
              id="command-group-title"
              type="text"
              value={groupTitle}
              onChange={(event) => setGroupTitle(event.target.value)}
              disabled={groupSaving}
              autoComplete="off"
              placeholder="WebMethod"
              maxLength={120}
              autoFocus
              className="field"
            />
            <p className="text-body-sm text-on-surface-variant">
              Commands in a group run in the order shown. Each terminal finishes opening before the
              next command starts.
            </p>
          </div>
          {groupFormError ? (
            <p role="alert" className="text-body-sm text-error">
              {groupFormError}
            </p>
          ) : null}
          <div className="flex justify-end gap-sm">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={closeGroupForm}
              disabled={groupSaving}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={groupSaving}>
              {groupSaving ? "Saving…" : editingGroupId !== null ? "Save group" : "Create group"}
            </button>
          </div>
        </form>
      ) : null}

      {formOpen ? (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex flex-col gap-sm rounded-md border border-outline-variant bg-surface-container-low p-md"
        >
          <h4 className="text-title-sm font-headline text-on-surface">
            {editingId !== null
              ? kind === "app"
                ? "Edit application"
                : "Edit command"
              : kind === "app"
                ? "New application"
                : "New command"}
          </h4>
          <div className="flex flex-wrap items-center gap-xs">
            <span className="text-label-md text-on-surface-variant">Type</span>
            <div
              role="group"
              aria-label="Command type"
              className="inline-flex rounded-md border border-outline-variant bg-surface-container p-0.5"
            >
              <button
                type="button"
                className={`rounded-sm px-sm py-xs text-label-md transition-colors duration-100 ease-out ${
                  kind === "shell"
                    ? "bg-primary-container text-on-primary-container"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
                onClick={() => {
                  setKind("shell");
                  setFormError(null);
                }}
                disabled={saving}
                aria-pressed={kind === "shell"}
              >
                <span className="inline-flex items-center gap-xs">
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    terminal
                  </span>
                  Shell command
                </span>
              </button>
              <button
                type="button"
                className={`rounded-sm px-sm py-xs text-label-md transition-colors duration-100 ease-out ${
                  kind === "app"
                    ? "bg-primary-container text-on-primary-container"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
                onClick={() => {
                  setKind("app");
                  setFormError(null);
                }}
                disabled={saving}
                aria-pressed={kind === "app"}
              >
                <span className="inline-flex items-center gap-xs">
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    apps
                  </span>
                  Installed application
                </span>
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-xs">
            <label htmlFor="command-title" className="text-label-md text-on-surface-variant">
              Title (optional)
            </label>
            <input
              id="command-title"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={saving}
              autoComplete="off"
              placeholder={kind === "app" ? "Open logs viewer" : "Run Integration Server"}
              maxLength={120}
              autoFocus
              className="field"
            />
            <p className="text-body-sm text-on-surface-variant">
              {kind === "app"
                ? "Shown in the command list. Leave empty to use the application name."
                : "Shown in the command list and used as the terminal tab title."}
            </p>
          </div>
          {kind === "app" ? (
            <>
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center justify-between gap-sm">
                  <span className="text-label-md text-on-surface-variant">
                    Installed application
                  </span>
                  <div className="flex flex-wrap items-center gap-xs">
                    <input
                      type="search"
                      value={appQuery}
                      onChange={(event) => setAppQuery(event.target.value)}
                      disabled={saving || appStatus === "loading"}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="Search applications"
                      aria-label="Search installed applications"
                      className="field w-[200px]"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void browseApp()}
                      disabled={saving || browsingApp}
                      aria-label="Browse for an application"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        folder_open
                      </span>
                      {browsingApp ? "Opening…" : "Browse"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setAppRefresh((value) => value + 1)}
                      disabled={saving || appStatus === "loading"}
                    >
                      <span
                        className={`material-symbols-outlined text-[16px] ${
                          appStatus === "loading" ? "animate-spin" : ""
                        }`}
                        aria-hidden="true"
                      >
                        {appStatus === "loading" ? "progress_activity" : "refresh"}
                      </span>
                      Rescan
                    </button>
                  </div>
                </div>
                {appStatus === "loading" ? (
                  <div
                    role="status"
                    className="flex items-center justify-center gap-sm rounded-md border border-outline-variant bg-surface-container px-md py-lg text-body-sm text-on-surface-variant"
                  >
                    <span
                      className="material-symbols-outlined animate-spin text-[18px]"
                      aria-hidden="true"
                    >
                      progress_activity
                    </span>
                    Looking for installed applications…
                  </div>
                ) : appStatus === "error" ? (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-sm rounded-md border border-error bg-error-container px-sm py-xs text-body-sm text-on-error-container"
                  >
                    <p className="min-w-0 break-words">
                      {appError ?? "Could not list installed applications."}
                    </p>
                    <button
                      type="button"
                      className="btn btn-secondary shrink-0"
                      onClick={() => setAppRefresh((value) => value + 1)}
                    >
                      Retry
                    </button>
                  </div>
                ) : installedApps.length === 0 ? (
                  <div className="flex flex-col items-center gap-xs rounded-md border border-dashed border-outline-variant bg-surface-container px-md py-lg text-center">
                    <span
                      className="material-symbols-outlined text-[28px] text-outline"
                      aria-hidden="true"
                    >
                      apps
                    </span>
                    <p className="text-title-sm font-headline text-on-surface">
                      No applications found
                    </p>
                    <p className="max-w-[380px] text-body-sm text-on-surface-variant">
                      StickyDev looked in the usual start menu or application folders for this
                      system. Rescan after installing an application.
                    </p>
                  </div>
                ) : filteredApps.length === 0 ? (
                  <div className="flex items-center justify-between gap-sm rounded-md border border-outline-variant bg-surface-container px-sm py-sm text-body-sm text-on-surface-variant">
                    <p className="min-w-0">No applications match "{appQuery.trim()}".</p>
                    <button
                      type="button"
                      className="btn btn-ghost shrink-0"
                      onClick={() => setAppQuery("")}
                    >
                      Clear search
                    </button>
                  </div>
                ) : (
                  <div
                    role="radiogroup"
                    aria-label="Installed applications"
                    className="max-h-[260px] overflow-y-auto rounded-md border border-outline-variant bg-surface-container"
                  >
                    {filteredApps.map((app) => {
                      const selected = app.path === appPath;
                      return (
                        <label
                          key={app.id}
                          className={`flex cursor-pointer items-center gap-sm border-b border-outline-variant px-sm py-xs last:border-b-0 transition-colors duration-100 ease-out ${
                            selected
                              ? "bg-primary-container text-on-primary-container"
                              : "text-on-surface hover:bg-surface-container-high"
                          }`}
                        >
                          <input
                            type="radio"
                            name="installed-app"
                            value={app.path}
                            checked={selected}
                            onChange={() => {
                              setAppPath(app.path);
                              setAppIcon(app.icon);
                              setAppName(app.name);
                              setFormError(null);
                            }}
                            disabled={saving}
                            className="h-4 w-4 shrink-0 accent-primary"
                          />
                          {app.icon ? (
                            <img
                              src={app.icon}
                              alt=""
                              width={20}
                              height={20}
                              className="h-5 w-5 shrink-0 rounded-sm object-contain"
                            />
                          ) : (
                            <span
                              className="material-symbols-outlined shrink-0 text-[20px] text-on-surface-variant"
                              aria-hidden="true"
                            >
                              apps
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-label-lg">{app.name}</span>
                            <span
                              className="block truncate font-mono text-mono-sm opacity-80"
                              title={app.path}
                            >
                              {app.path}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {appPath.trim().length > 0 ? (
                  <div className="flex flex-wrap items-center gap-sm rounded-md border border-outline-variant bg-surface-container px-sm py-xs">
                    {appIcon ? (
                      <img
                        src={appIcon}
                        alt=""
                        width={24}
                        height={24}
                        className="h-6 w-6 shrink-0 rounded-sm object-contain"
                      />
                    ) : (
                      <span
                        className="material-symbols-outlined shrink-0 text-[24px] text-on-surface-variant"
                        aria-hidden="true"
                      >
                        apps
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-label-lg text-on-surface">
                        {appName.trim().length > 0 ? appName.trim() : appNameFromPath(appPath)}
                      </p>
                      <p
                        className="truncate font-mono text-mono-sm text-on-surface-variant"
                        title={appPath}
                      >
                        {appPath}
                      </p>
                    </div>
                    {!selectedAppListed && appStatus === "ready" ? (
                      <span className="rounded-sm bg-surface-container-high px-xs py-0.5 text-label-sm text-on-surface-variant">
                        Not in current list
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-body-sm text-on-surface-variant">
                    Choose an installed application from the list, or use Browse when it is not
                    listed. StickyDev stores its path and icon with this note.
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-[160px_minmax(0,1fr)] gap-sm max-[520px]:grid-cols-1">
                <label className="flex flex-col gap-xs text-label-md text-on-surface-variant">
                  Shell
                  <select
                    value={shell}
                    onChange={(event) => setShell(event.target.value as ShellKind)}
                    disabled={saving}
                    className="field"
                  >
                    {shellOptions.map((kind) => (
                      <option key={kind} value={kind}>
                        {SHELL_LABELS[kind]}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex min-w-0 flex-col gap-xs">
                  <label htmlFor="command-cwd" className="text-label-md text-on-surface-variant">
                    Working folder
                  </label>
                  <div className="flex items-center gap-xs">
                    <input
                      id="command-cwd"
                      type="text"
                      value={cwd}
                      onChange={(event) => setCwd(event.target.value)}
                      disabled={saving}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder={folderPlaceholder}
                      maxLength={1000}
                      className="field min-w-0 flex-1 font-mono text-mono-sm"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary shrink-0"
                      onClick={() => void browseFolder()}
                      disabled={saving || browsingFolder}
                      aria-label="Browse for working folder"
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        folder_open
                      </span>
                      {browsingFolder ? "Opening…" : "Browse"}
                    </button>
                  </div>
                </div>
              </div>
              {shell === "wsl" ? (
                <div className="flex flex-col gap-xs">
                  <label
                    htmlFor="command-wsl-distro"
                    className="text-label-md text-on-surface-variant"
                  >
                    WSL distribution
                  </label>
                  <div className="flex flex-wrap items-center gap-sm">
                    <select
                      id="command-wsl-distro"
                      value={wslDistro}
                      onChange={(event) => setWslDistro(event.target.value)}
                      disabled={saving || distroStatus === "loading" || distroStatus === "error"}
                      className="field max-w-[260px] font-mono text-mono-sm"
                    >
                      {wslDistro === "" ? (
                        <option value="">
                          {distroStatus === "loading" ? "Loading…" : "Choose a distribution"}
                        </option>
                      ) : null}
                      {distroChoices.map((name) => (
                        <option key={name} value={name}>
                          {distros.includes(name) ? name : `${name} (not found)`}
                        </option>
                      ))}
                    </select>
                    {distroStatus === "loading" ? (
                      <span role="status" className="text-body-sm text-on-surface-variant">
                        Loading WSL distributions…
                      </span>
                    ) : null}
                  </div>
                  {distroStatus === "error" ? (
                    <div className="flex items-center justify-between gap-sm rounded-sm border border-outline-variant bg-surface-container p-sm">
                      <p role="alert" className="min-w-0 text-body-sm text-error">
                        {distroError}
                      </p>
                      <button
                        type="button"
                        className="btn btn-secondary shrink-0"
                        onClick={() => setDistroReloadKey((value) => value + 1)}
                      >
                        Retry
                      </button>
                    </div>
                  ) : null}
                  {distroStatus === "ready" && distros.length === 0 && wslDistro === "" ? (
                    <p className="text-body-sm text-on-surface-variant">
                      {"No WSL distributions found. Install one with wsl --install -d <distro>."}
                    </p>
                  ) : null}
                  <p className="text-body-sm text-on-surface-variant">
                    The command runs as a single argument to bash in the chosen distribution.
                    Windows paths convert automatically (C:\dev\app becomes /mnt/c/dev/app); Linux
                    paths and \\wsl$\ paths stay as written.
                  </p>
                </div>
              ) : null}
              <label className="flex flex-col gap-xs text-label-md text-on-surface-variant">
                Command
                <textarea
                  value={commandText}
                  onChange={(event) => setCommandText(event.target.value)}
                  onKeyDown={(event) => {
                    if (isModKey(event) && event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  disabled={saving}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder="npm run test"
                  maxLength={8000}
                  className="field font-mono text-mono-md"
                />
              </label>
              <p className="text-body-sm text-on-surface-variant">
                The command is passed as a single argument to the selected shell. Nothing runs until
                you click Run and confirm.
              </p>
            </>
          )}
          {noteGroups.length > 0 ? (
            <div className="flex flex-col gap-xs">
              <label htmlFor="command-group" className="text-label-md text-on-surface-variant">
                Group (optional)
              </label>
              <select
                id="command-group"
                value={groupIdDraft === null ? "" : String(groupIdDraft)}
                onChange={(event) =>
                  setGroupIdDraft(event.target.value === "" ? null : Number(event.target.value))
                }
                disabled={saving}
                className="field max-w-[320px]"
              >
                <option value="">No group</option>
                {noteGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.title}
                  </option>
                ))}
              </select>
              <p className="text-body-sm text-on-surface-variant">
                Grouped commands run when you run their group, in the order shown.
              </p>
            </div>
          ) : null}
          <div className="flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <span className="text-label-md text-on-surface-variant">
                Environment variables (optional)
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={addEnvRow}
                disabled={saving || envVarsDraft.length >= MAX_ENV_VARS}
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  add
                </span>
                Add variable
              </button>
            </div>
            {envVarsDraft.length === 0 ? (
              <p className="text-body-sm text-on-surface-variant">
                Added to the process environment when the command runs, never appended to the
                command text.
              </p>
            ) : (
              <>
                <div className="flex flex-col gap-xs">
                  {envVarsDraft.map((item, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-center gap-xs max-[560px]:grid-cols-1"
                    >
                      <input
                        type="text"
                        value={item.key}
                        onChange={(event) => updateEnvRow(index, { key: event.target.value })}
                        disabled={saving}
                        spellCheck={false}
                        autoComplete="off"
                        autoCapitalize="off"
                        autoCorrect="off"
                        placeholder="API_URL"
                        maxLength={MAX_ENV_KEY_CHARS}
                        aria-label={`Environment variable name ${index + 1}`}
                        className="field min-w-0 font-mono text-mono-sm"
                      />
                      <input
                        type="text"
                        value={item.value}
                        onChange={(event) => updateEnvRow(index, { value: event.target.value })}
                        disabled={saving}
                        spellCheck={false}
                        autoComplete="off"
                        autoCapitalize="off"
                        autoCorrect="off"
                        placeholder="Value"
                        maxLength={MAX_ENV_VALUE_CHARS}
                        aria-label={`Value for environment variable ${index + 1}`}
                        className="field min-w-0 font-mono text-mono-sm"
                      />
                      <button
                        type="button"
                        className="icon-btn hover:text-error"
                        onClick={() => removeEnvRow(index)}
                        disabled={saving}
                        aria-label={`Remove environment variable ${index + 1}`}
                        title="Remove variable"
                      >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                          delete
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
                <p className="text-body-sm text-on-surface-variant">
                  {formatCount(envVarsDraft.length, "variable", "variables")} up to {MAX_ENV_VARS}.
                  Names use letters, digits, and underscores. Shown in the Run confirmation before
                  the process starts.
                </p>
              </>
            )}
          </div>
          {formError ? (
            <p role="alert" className="text-body-sm text-error">
              {formError}
            </p>
          ) : null}
          <div className="flex justify-end gap-sm">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={closeForm}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : editingId !== null ? "Save command" : "Add command"}
            </button>
          </div>
        </form>
      ) : null}

      {noteCommands.length === 0 && noteGroups.length === 0 && !formOpen && !groupFormOpen ? (
        <div className="flex flex-col items-center gap-sm rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-lg text-center">
          <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
            terminal
          </span>
          <h4 className="text-title-sm font-headline text-on-surface">No commands yet</h4>
          <p className="max-w-[420px] text-body-sm text-on-surface-variant">
            Save a shell command with its working folder, or attach an installed application with
            its icon. Run either one in the terminal dock, a new window, or as a group in sequence
            after confirming.
          </p>
          <button type="button" className="btn btn-primary mt-xs" onClick={openNewForm}>
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              add
            </span>
            Add first command
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-md">
          {noteGroups.length > 0 ? (
            <div className="flex flex-col gap-sm">
              {noteGroups.map((group) => {
                const steps = groupCommands(group.id);
                const groupIsLaunching = launchingGroupId === group.id;
                return (
                  <CommandGroupCard
                    key={group.id}
                    group={group}
                    commands={steps}
                    ungroupedCommands={ungroupedCommands}
                    launching={groupIsLaunching}
                    launchingLabel={
                      groupIsLaunching
                        ? groupProgressLabel(groupRunProgress?.mode ?? "tab", groupRunProgress)
                        : undefined
                    }
                    runDisabled={launching}
                    launchingId={launchingId}
                    launchingGroupId={launchingGroupId}
                    visibilityBusyId={visibilityBusyId}
                    reorderGroupCommands={reorderGroupCommands}
                    onRunGroup={requestGroupRun}
                    onRenameGroup={openRenameGroup}
                    onDeleteGroup={(target) => {
                      setGroupDeleteError(null);
                      setGroupDeleteTarget(target);
                    }}
                    onAddCommandToGroup={(commandId, groupId) =>
                      void assignCommandToGroup(commandId, groupId)
                    }
                    onRunCommand={requestRun}
                    onEditCommand={openEditForm}
                    onDeleteCommand={(target) => {
                      setDeleteError(null);
                      setDeleteTarget(target);
                    }}
                    onToggleVisibility={(target) => void toggleVisibility(target)}
                  />
                );
              })}
            </div>
          ) : null}

          {noteGroups.length > 0 ? (
            <div className="flex flex-col gap-sm">
              <h4 className="text-title-sm font-headline text-on-surface">Ungrouped commands</h4>
              {ungroupedCommands.length === 0 ? (
                <p className="text-body-sm text-on-surface-variant">Every command is in a group.</p>
              ) : (
                <div className="flex flex-col gap-sm">
                  {ungroupedCommands.map((command) => (
                    <CommandItem
                      key={command.id}
                      command={command}
                      dragHandleProps={reorder.dragHandleProps(command)}
                      dropProps={reorder.dropProps(command)}
                      dragging={reorder.isDragging(command)}
                      dropTarget={reorder.isDropTarget(command)}
                      launching={launchingId === command.id}
                      runDisabled={launching}
                      visibilityBusy={visibilityBusyId === command.id}
                      onRun={requestRun}
                      onEdit={openEditForm}
                      onDelete={(target) => {
                        setDeleteError(null);
                        setDeleteTarget(target);
                      }}
                      onToggleVisibility={(target) => void toggleVisibility(target)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-sm">
              {ungroupedCommands.map((command) => (
                <CommandItem
                  key={command.id}
                  command={command}
                  dragHandleProps={reorder.dragHandleProps(command)}
                  dropProps={reorder.dropProps(command)}
                  dragging={reorder.isDragging(command)}
                  dropTarget={reorder.isDropTarget(command)}
                  launching={launchingId === command.id}
                  runDisabled={launching}
                  visibilityBusy={visibilityBusyId === command.id}
                  onRun={requestRun}
                  onEdit={openEditForm}
                  onDelete={(target) => {
                    setDeleteError(null);
                    setDeleteTarget(target);
                  }}
                  onToggleVisibility={(target) => void toggleVisibility(target)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <CommandHistoryDialog open={historyOpen} note={note} onClose={() => setHistoryOpen(false)} />

      <RunCommandDialog
        command={runTarget?.command ?? null}
        mode={runTarget?.mode ?? "tab"}
        note={note}
        busy={runBusy}
        error={runError}
        trustChecked={runTrust}
        onTrustChange={setRunTrust}
        onCancel={() => {
          if (!runBusy) {
            setRunTarget(null);
            setRunError(null);
            setRunTrust(false);
          }
        }}
        onConfirm={() => {
          void confirmRun();
        }}
      />

      <RunCommandGroupDialog
        group={groupRunTarget?.group ?? null}
        commands={groupRunTarget?.commands ?? []}
        mode={groupRunTarget?.mode ?? "tab"}
        note={note}
        busy={groupRunBusy}
        busyLabel={groupBusyLabel}
        trustChecked={groupRunTrust}
        onTrustChange={setGroupRunTrust}
        onCancel={() => {
          if (!groupRunBusy) {
            setGroupRunTarget(null);
            setGroupRunTrust(false);
            setGroupRunProgress(null);
          }
        }}
        onConfirm={() => {
          void confirmGroupRun();
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this command?"
        description="This permanently deletes the saved command. A terminal tab running it is stopped. Commands already opened in a separate window are not affected."
        confirmLabel="Delete command"
        tone="danger"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void confirmDelete();
        }}
      />

      <ConfirmDialog
        open={groupDeleteTarget !== null}
        title="Delete this command group?"
        description="This deletes the group and its step order. Its commands stay saved and move back to ungrouped commands. Terminals already open are not affected."
        confirmLabel="Delete group"
        tone="danger"
        busy={groupDeleting}
        error={groupDeleteError}
        onCancel={() => {
          setGroupDeleteTarget(null);
          setGroupDeleteError(null);
        }}
        onConfirm={() => {
          void confirmDeleteGroup();
        }}
      />
    </section>
  );
}
