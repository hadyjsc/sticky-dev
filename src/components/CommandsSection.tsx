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

import * as api from "../lib/api";
import { useReorder } from "../hooks/useReorder";
import {
  MAX_ENV_KEY_CHARS,
  MAX_ENV_VALUE_CHARS,
  MAX_ENV_VARS,
  validateEnvVars,
} from "../lib/envVars";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { isModKey } from "../lib/shortcuts";
import { firstLine, formatCount } from "../lib/text";
import { useTerminal } from "../state/terminal";
import { useWorkspace } from "../state/workspace";
import {
  SHELL_CHIPS,
  SHELL_LABELS,
  shellOptionsFor,
  type Command,
  type EnvVar,
  type Note,
  type ShellKind,
} from "../types";
import { CommandHistoryDialog } from "./CommandHistoryDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { RunCommandDialog, type RunMode } from "./RunCommandDialog";
import { StickyVisibilityToggle } from "./StickyVisibilityToggle";

interface CommandsSectionProps {
  note: Note;
}

interface RunSplitButtonProps {
  command: Command;
  commandSnippet: string;
  launching: boolean;
  onRun: (command: Command, mode: RunMode) => void;
}

function shellChipClass(shell: ShellKind): string {
  return shell === "wsl"
    ? "bg-secondary-container text-on-surface"
    : "bg-primary-container text-on-primary-container";
}

function shortCommand(commandText: string): string {
  const line =
    commandText
      .split(/\r?\n/)
      .find((item) => item.trim().length > 0)
      ?.trim() ?? "";
  return line.length > 0 ? firstLine(line, 48) : "command";
}

function commandSnippetOf(command: Command): string {
  const title = command.title.trim();
  return title.length > 0 ? firstLine(title, 48) : shortCommand(command.commandText);
}

function RunSplitButton({ command, commandSnippet, launching, onRun }: RunSplitButtonProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openFocusRef = useRef<"first" | "last">("first");
  const toggleId = useId();
  const menuId = useId();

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
    if (launching) {
      setOpen(false);
    }
  }, [launching]);

  function choose(mode: RunMode) {
    setOpen(false);
    mainRef.current?.focus();
    onRun(command, mode);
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
          onRun(command, "tab");
        }}
        disabled={launching}
        aria-label={`Run command ${commandSnippet} in terminal dock`}
      >
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
          play_arrow
        </span>
        <span>{launching ? "Starting…" : "Run"}</span>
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
        disabled={launching}
        aria-label={`Run options for command ${commandSnippet}`}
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
            <span>Run in terminal tab</span>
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
            <span>Run in new window</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface RunRequest {
  command: Command;
  mode: RunMode;
}

export function CommandsSection({ note }: CommandsSectionProps) {
  const {
    commands,
    settings,
    availableShells,
    createCommand,
    updateCommand,
    deleteCommand,
    reorderCommands,
    updateNote,
  } = useWorkspace();
  const { runCommandInTab } = useTerminal();

  const noteCommands = commands
    .filter((command) => command.noteId === note.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const reorder = useReorder({
    items: noteCommands,
    nameOf: commandSnippetOf,
    noun: "command",
    apply: (ids) => reorderCommands(note.id, ids),
  });

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [shell, setShell] = useState<ShellKind>("powershell");
  const shellOptions = shellOptionsFor(availableShells, shell);
  const folderPlaceholder = availableShells.includes("powershell")
    ? "C:\\Users\\you\\projects\\app"
    : "/home/you/projects/app";
  const [wslDistro, setWslDistro] = useState("");
  const [cwd, setCwd] = useState("");
  const [commandText, setCommandText] = useState("");
  const [envVarsDraft, setEnvVarsDraft] = useState<EnvVar[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [distros, setDistros] = useState<string[]>([]);
  const [distroStatus, setDistroStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [distroError, setDistroError] = useState<string | null>(null);
  const [distroReloadKey, setDistroReloadKey] = useState(0);

  const [deleteTarget, setDeleteTarget] = useState<Command | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [runTarget, setRunTarget] = useState<RunRequest | null>(null);
  const [runTrust, setRunTrust] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<number | null>(null);
  const [visibilityBusyId, setVisibilityBusyId] = useState<number | null>(null);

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

  function openNewForm() {
    const available = shellOptionsFor(availableShells);
    setEditingId(null);
    setTitle("");
    setShell(available.includes(settings.defaultShell) ? settings.defaultShell : available[0]);
    setWslDistro("");
    setCwd(settings.defaultWorkingFolder);
    setCommandText("");
    setEnvVarsDraft([]);
    setFormError(null);
    setDistroStatus("idle");
    setDistroError(null);
    setFormOpen(true);
  }

  function openEditForm(command: Command) {
    setEditingId(command.id);
    setTitle(command.title);
    setShell(command.shell);
    setWslDistro(command.wslDistro);
    setCwd(command.cwd);
    setCommandText(command.commandText);
    setEnvVarsDraft(command.envVars.map((item) => ({ ...item })));
    setFormError(null);
    setFormOpen(true);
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
    setFormError(null);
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
    const envVars = envVarsDraft.map((item) => ({ key: item.key.trim(), value: item.value }));
    const envError = validateEnvVars(envVars);
    if (envError) {
      setFormError(envError);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const input = {
        title: trimmedTitle,
        shell,
        wslDistro: shell === "wsl" ? trimmedDistro : "",
        cwd: trimmedCwd,
        commandText: trimmedCommand,
        envVars,
      };
      if (editingId !== null) {
        await updateCommand(editingId, input);
        showNotice("Command updated.");
      } else {
        await createCommand(note.id, input);
        showNotice("Command added.");
      }
      closeForm();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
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

  async function executeRun(command: Command, mode: RunMode): Promise<void> {
    if (mode === "new-window") {
      const result = await api.runCommandInNewWindow(command.id);
      showNotice(
        result.launcher === "windows-terminal"
          ? "Command opened in a new Windows Terminal window."
          : "Command opened in a new console window.",
      );
      return;
    }
    await runCommandInTab(command);
  }

  async function handleDirectRun(command: Command, mode: RunMode) {
    if (launchingId !== null) {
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
    if (launchingId !== null) {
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

  return (
    <section aria-labelledby="commands-heading" className="flex flex-col gap-sm">
      <div className="flex flex-wrap items-start justify-between gap-sm">
        <div className="min-w-0">
          <h3 id="commands-heading" className="text-title-md font-headline text-on-surface">
            Commands
          </h3>
          <p className="text-label-sm text-on-surface-variant">
            Click Run to execute in terminal dock
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-xs">
          <button type="button" className="btn btn-secondary" onClick={() => setHistoryOpen(true)}>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              history
            </span>
            History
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

      {formOpen ? (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="flex flex-col gap-sm rounded-md border border-outline-variant bg-surface-container-low p-md"
        >
          <h4 className="text-title-sm font-headline text-on-surface">
            {editingId !== null ? "Edit command" : "New command"}
          </h4>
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
              placeholder="Run Integration Server"
              maxLength={120}
              autoFocus
              className="field"
            />
            <p className="text-body-sm text-on-surface-variant">
              Shown in the command list and used as the terminal tab title.
            </p>
          </div>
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
              <label htmlFor="command-wsl-distro" className="text-label-md text-on-surface-variant">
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
                The command runs as a single argument to bash in the chosen distribution. Windows
                paths convert automatically (C:\dev\app becomes /mnt/c/dev/app); Linux paths and
                \\wsl$\ paths stay as written.
              </p>{" "}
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
            The command is passed as a single argument to the selected shell. Nothing runs until you
            click Run and confirm.
          </p>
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

      {noteCommands.length === 0 && !formOpen ? (
        <div className="flex flex-col items-center gap-sm rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-lg text-center">
          <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
            terminal
          </span>
          <h4 className="text-title-sm font-headline text-on-surface">No commands yet</h4>
          <p className="max-w-[380px] text-body-sm text-on-surface-variant">
            Save a PowerShell, Command Prompt, or WSL command with its working folder and
            environment variables, then run it in the terminal dock or a new window after
            confirming.
          </p>
          <button type="button" className="btn btn-primary mt-xs" onClick={openNewForm}>
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              add
            </span>
            Add first command
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-sm">
          {noteCommands.map((command) => {
            const commandTitle = command.title.trim();
            const commandSnippet = commandSnippetOf(command);
            const launching = launchingId === command.id;
            const dragging = reorder.isDragging(command);
            const dropTarget = reorder.isDropTarget(command);
            const chipTitle =
              command.shell === "wsl" && command.wslDistro
                ? `WSL · ${command.wslDistro}`
                : (SHELL_LABELS[command.shell] ?? command.shell);
            return (
              <article
                key={command.id}
                {...reorder.dropProps(command)}
                className={`flex flex-wrap items-center justify-between gap-md rounded-md border bg-surface-container p-sm transition-colors duration-100 ease-out ${
                  dropTarget
                    ? "border-primary ring-2 ring-primary ring-offset-2 ring-offset-background"
                    : "border-outline-variant"
                } ${dragging ? "opacity-60" : ""}`}
              >
                <div className="min-w-0 flex-1">
                  {commandTitle.length > 0 ? (
                    <h4 className="truncate text-title-sm text-on-surface" title={commandTitle}>
                      {commandTitle}
                    </h4>
                  ) : null}
                  <div
                    className={`flex flex-wrap items-center gap-xs ${
                      commandTitle.length > 0 ? "mt-xs" : ""
                    }`}
                  >
                    <span
                      title={chipTitle}
                      className={`rounded-sm px-xs py-0.5 font-mono text-mono-sm ${shellChipClass(command.shell)}`}
                    >
                      {SHELL_CHIPS[command.shell] ?? command.shell}
                    </span>
                    <span className="inline-flex min-w-0 items-center gap-1 text-on-surface-variant">
                      <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                        folder
                      </span>
                      <span className="truncate font-mono text-mono-sm" title={command.cwd}>
                        {command.cwd}
                      </span>
                    </span>
                    {command.envVars.length > 0 ? (
                      <span
                        className="inline-flex items-center gap-1 text-label-sm text-on-surface-variant"
                        title={command.envVars.map((item) => item.key).join(", ")}
                      >
                        <span
                          className="material-symbols-outlined text-label-md"
                          aria-hidden="true"
                        >
                          variable_add
                        </span>
                        {formatCount(command.envVars.length, "env var")}
                      </span>
                    ) : null}
                  </div>
                  <code
                    className="mt-xs block truncate font-mono text-mono-md text-on-surface"
                    title={command.commandText}
                  >
                    {command.commandText.replace(/\s+/g, " ")}
                  </code>
                </div>
                <div className="flex shrink-0 items-center gap-xs">
                  <button
                    {...reorder.dragHandleProps(command)}
                    className="icon-btn cursor-grab active:cursor-grabbing"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      drag_indicator
                    </span>
                  </button>
                  <StickyVisibilityToggle
                    visible={command.showOnSticky}
                    itemName={`command ${commandSnippet}`}
                    onToggle={() => void toggleVisibility(command)}
                    disabled={visibilityBusyId === command.id}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => openEditForm(command)}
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
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(command);
                    }}
                    aria-label={`Delete command ${commandSnippet}`}
                    title="Delete command"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      delete
                    </span>
                  </button>
                  <RunSplitButton
                    command={command}
                    commandSnippet={commandSnippet}
                    launching={launching}
                    onRun={requestRun}
                  />
                </div>
              </article>
            );
          })}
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
    </section>
  );
}
