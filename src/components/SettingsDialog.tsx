import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { LIGHT_PALETTE_PREVIEW } from "../lib/colors";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { SHORTCUTS } from "../lib/shortcuts";
import { useTheme } from "../state/theme";
import { useWorkspace } from "../state/workspace";
import {
  LIGHT_PALETTE_LABELS,
  LIGHT_PALETTE_ORDER,
  SHELL_LABELS,
  WINDOWS_SHELLS,
  shellOptionsFor,
  type LightPalette,
  type Settings,
  type ShellKind,
  type UpdateStatus,
} from "../types";
import { Modal } from "./Modal";

const FONT_SIZE_MIN = 9;
const FONT_SIZE_MAX = 24;
const SCROLLBACK_MIN = 500;
const SCROLLBACK_MAX = 50000;
const FOLDER_MAX_CHARS = 1000;

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  updateStatus: UpdateStatus | null;
  checkingForUpdates: boolean;
  onCheckForUpdates: () => void;
}

interface Draft {
  lightPalette: LightPalette;
  fontSize: string;
  scrollback: string;
  defaultShell: ShellKind;
  defaultWorkingFolder: string;
  stickyAlwaysOnTop: boolean;
  globalShortcutEnabled: boolean;
}

function draftFromSettings(
  settings: Settings,
  availableShells: ShellKind[] | undefined,
  lightPalette: LightPalette,
): Draft {
  const shells = availableShells && availableShells.length > 0 ? availableShells : WINDOWS_SHELLS;
  const defaultShell = shells.includes(settings.defaultShell) ? settings.defaultShell : shells[0];
  return {
    lightPalette,
    fontSize: String(settings.terminalFontSize),
    scrollback: String(settings.terminalScrollback),
    defaultShell,
    defaultWorkingFolder: settings.defaultWorkingFolder,
    stickyAlwaysOnTop: settings.stickyAlwaysOnTop,
    globalShortcutEnabled: settings.globalShortcutEnabled,
  };
}

function parseWholeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) ? value : null;
}

export function SettingsDialog({
  open,
  onClose,
  updateStatus,
  checkingForUpdates,
  onCheckForUpdates,
}: SettingsDialogProps) {
  const { settings, updateSettings, availableShells } = useWorkspace();
  const { lightPalette, setLightPalette } = useTheme();
  const titleId = useId();
  const folderInputId = useId();
  const [draft, setDraft] = useState<Draft>(() =>
    draftFromSettings(settings, availableShells, lightPalette),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const fontSizeRef = useRef<HTMLInputElement>(null);
  const scrollbackRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setDraft(draftFromSettings(settings, availableShells, lightPalette));
      setError(null);
      setBrowsing(false);
    }
    // The draft resets from saved settings each time the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function updateDraft<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function browseFolder() {
    if (saving || browsing) {
      return;
    }
    setBrowsing(true);
    setError(null);
    try {
      const initial = draft.defaultWorkingFolder.trim();
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Choose default working folder",
        ...(initial.length > 0 ? { defaultPath: initial } : {}),
      });
      if (typeof selected === "string" && selected.length > 0) {
        updateDraft("defaultWorkingFolder", selected);
      }
    } catch (pickerError) {
      setError(`Could not open the folder picker: ${errorMessage(pickerError)}`);
    } finally {
      setBrowsing(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const fontSize = parseWholeNumber(draft.fontSize);
    if (fontSize === null || fontSize < FONT_SIZE_MIN || fontSize > FONT_SIZE_MAX) {
      setError(
        `Terminal font size must be a whole number between ${FONT_SIZE_MIN} and ${FONT_SIZE_MAX}.`,
      );
      fontSizeRef.current?.focus();
      return;
    }
    const scrollback = parseWholeNumber(draft.scrollback);
    if (scrollback === null || scrollback < SCROLLBACK_MIN || scrollback > SCROLLBACK_MAX) {
      setError(
        `Terminal scrollback must be a whole number between ${SCROLLBACK_MIN} and ${SCROLLBACK_MAX} lines.`,
      );
      scrollbackRef.current?.focus();
      return;
    }
    const workingFolder = draft.defaultWorkingFolder.trim();
    if (workingFolder.length > FOLDER_MAX_CHARS) {
      setError(`Default working folder must be ${FOLDER_MAX_CHARS} characters or fewer.`);
      folderRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateSettings({
        terminalFontSize: fontSize,
        terminalScrollback: scrollback,
        defaultShell: draft.defaultShell,
        defaultWorkingFolder: workingFolder,
        stickyAlwaysOnTop: draft.stickyAlwaysOnTop,
        globalShortcutEnabled: draft.globalShortcutEnabled,
      });
      setLightPalette(draft.lightPalette);
      showNotice("Settings saved.");
      onClose();
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) {
          onClose();
        }
      }}
      labelledBy={titleId}
      className="w-[540px] max-w-[calc(100vw-32px)]"
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col">
        <div className="flex items-center justify-between gap-sm border-b border-outline-variant px-md py-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              settings
            </span>
            <h2 id={titleId} className="text-title-md font-headline text-on-surface">
              Settings
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={saving}
            aria-label="Close settings"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <div className="flex max-h-[calc(100vh-200px)] flex-col gap-md overflow-y-auto px-md py-md">
          <section aria-labelledby={`${titleId}-appearance`} className="flex flex-col gap-sm">
            <h3
              id={`${titleId}-appearance`}
              className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
            >
              Appearance
            </h3>
            <fieldset aria-describedby={`${titleId}-palette-hint`} className="flex flex-col gap-xs">
              <legend className="mb-xs text-label-md text-on-surface">Light theme palette</legend>
              <div className="grid grid-cols-2 gap-xs min-[480px]:grid-cols-3">
                {LIGHT_PALETTE_ORDER.map((palette) => {
                  const preview = LIGHT_PALETTE_PREVIEW[palette];
                  const selected = draft.lightPalette === palette;
                  return (
                    <label
                      key={palette}
                      className={`flex min-w-0 cursor-pointer items-center gap-xs rounded-md border px-sm py-xs transition-colors duration-100 ease-out ${
                        selected
                          ? "border-primary bg-surface-container-high"
                          : "border-outline-variant bg-surface-container-low hover:border-outline"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${titleId}-light-palette`}
                        value={palette}
                        checked={selected}
                        onChange={() => updateDraft("lightPalette", palette)}
                        disabled={saving}
                        className="h-4 w-4 shrink-0 accent-primary"
                      />
                      <span
                        aria-hidden="true"
                        className="flex h-7 w-10 shrink-0 overflow-hidden rounded-sm border border-outline-variant"
                      >
                        <span
                          className="h-full w-1/2"
                          style={{ backgroundColor: preview.background }}
                        />
                        <span className="flex h-full w-1/2 flex-col">
                          <span className="h-1/2" style={{ backgroundColor: preview.primary }} />
                          <span className="h-1/2" style={{ backgroundColor: preview.surface }} />
                        </span>
                      </span>
                      <span className="min-w-0 truncate text-label-md text-on-surface">
                        {LIGHT_PALETTE_LABELS[palette]}
                      </span>
                    </label>
                  );
                })}
              </div>
              <p id={`${titleId}-palette-hint`} className="text-body-sm text-on-surface-variant">
                Applies when the Light theme is active, including sticky and quick capture windows.
                Dark and high contrast keep their own palettes.
              </p>
            </fieldset>
          </section>

          <section aria-labelledby={`${titleId}-terminal`} className="flex flex-col gap-sm">
            <h3
              id={`${titleId}-terminal`}
              className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
            >
              Terminal
            </h3>
            <div className="grid grid-cols-2 gap-md">
              <div className="flex flex-col gap-xs">
                <label htmlFor={`${titleId}-font-size`} className="text-label-md text-on-surface">
                  Font size
                </label>
                <input
                  id={`${titleId}-font-size`}
                  ref={fontSizeRef}
                  type="number"
                  inputMode="numeric"
                  min={FONT_SIZE_MIN}
                  max={FONT_SIZE_MAX}
                  step={1}
                  value={draft.fontSize}
                  onChange={(event) => updateDraft("fontSize", event.target.value)}
                  disabled={saving}
                  autoFocus
                  aria-describedby={`${titleId}-font-size-hint`}
                  className="field w-28 font-mono text-mono-md"
                />
                <p
                  id={`${titleId}-font-size-hint`}
                  className="text-body-sm text-on-surface-variant"
                >
                  {FONT_SIZE_MIN} to {FONT_SIZE_MAX} points. Applies to open tabs.
                </p>
              </div>
              <div className="flex flex-col gap-xs">
                <label htmlFor={`${titleId}-scrollback`} className="text-label-md text-on-surface">
                  Scrollback lines
                </label>
                <input
                  id={`${titleId}-scrollback`}
                  ref={scrollbackRef}
                  type="number"
                  inputMode="numeric"
                  min={SCROLLBACK_MIN}
                  max={SCROLLBACK_MAX}
                  step={1}
                  value={draft.scrollback}
                  onChange={(event) => updateDraft("scrollback", event.target.value)}
                  disabled={saving}
                  aria-describedby={`${titleId}-scrollback-hint`}
                  className="field w-36 font-mono text-mono-md"
                />
                <p
                  id={`${titleId}-scrollback-hint`}
                  className="text-body-sm text-on-surface-variant"
                >
                  {SCROLLBACK_MIN} to {SCROLLBACK_MAX} lines kept per tab.
                </p>
              </div>
            </div>
          </section>

          <section aria-labelledby={`${titleId}-commands`} className="flex flex-col gap-sm">
            <h3
              id={`${titleId}-commands`}
              className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
            >
              New commands
            </h3>
            <div className="flex flex-col gap-xs">
              <label htmlFor={`${titleId}-shell`} className="text-label-md text-on-surface">
                Default shell
              </label>
              <select
                id={`${titleId}-shell`}
                value={draft.defaultShell}
                onChange={(event) => updateDraft("defaultShell", event.target.value as ShellKind)}
                disabled={saving}
                aria-describedby={`${titleId}-shell-hint`}
                className="field max-w-[260px]"
              >
                {shellOptionsFor(availableShells, draft.defaultShell).map((kind) => (
                  <option key={kind} value={kind}>
                    {SHELL_LABELS[kind]}
                  </option>
                ))}
              </select>
              <p id={`${titleId}-shell-hint`} className="text-body-sm text-on-surface-variant">
                Selected when you add a command. Existing commands keep their shell.
              </p>
            </div>
            <div className="flex flex-col gap-xs">
              <label htmlFor={folderInputId} className="text-label-md text-on-surface">
                Default working folder
              </label>
              <div className="flex items-center gap-xs">
                <input
                  id={folderInputId}
                  ref={folderRef}
                  type="text"
                  value={draft.defaultWorkingFolder}
                  onChange={(event) => updateDraft("defaultWorkingFolder", event.target.value)}
                  disabled={saving}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="C:\Users\you\projects"
                  maxLength={FOLDER_MAX_CHARS}
                  aria-describedby={`${titleId}-folder-hint`}
                  className="field min-w-0 flex-1 font-mono text-mono-sm"
                />
                <button
                  type="button"
                  className="btn btn-secondary shrink-0"
                  onClick={() => void browseFolder()}
                  disabled={saving || browsing}
                  aria-label="Browse for default working folder"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    folder_open
                  </span>
                  {browsing ? "Opening…" : "Browse"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost shrink-0"
                  onClick={() => updateDraft("defaultWorkingFolder", "")}
                  disabled={saving || draft.defaultWorkingFolder.length === 0}
                  aria-label="Clear default working folder"
                >
                  Clear
                </button>
              </div>
              <p id={`${titleId}-folder-hint`} className="text-body-sm text-on-surface-variant">
                Filled in when you add a command. Leave empty to type a folder each time.
              </p>
            </div>
          </section>

          <section aria-labelledby={`${titleId}-sticky`} className="flex flex-col gap-xs">
            <h3
              id={`${titleId}-sticky`}
              className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
            >
              Sticky notes
            </h3>
            <label className="flex cursor-pointer items-start gap-sm">
              <input
                type="checkbox"
                checked={draft.stickyAlwaysOnTop}
                onChange={(event) => updateDraft("stickyAlwaysOnTop", event.target.checked)}
                disabled={saving}
                aria-describedby={`${titleId}-sticky-hint`}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-body-md text-on-surface">
                  Keep new sticky notes always on top
                </span>
                <span
                  id={`${titleId}-sticky-hint`}
                  className="text-body-sm text-on-surface-variant"
                >
                  New sticky windows open above other windows. Each sticky note still has its own
                  pin button for the current window.
                </span>
              </span>
            </label>
          </section>

          <section aria-labelledby={`${titleId}-capture`} className="flex flex-col gap-xs">
            <h3
              id={`${titleId}-capture`}
              className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
            >
              Quick capture
            </h3>
            <label className="flex cursor-pointer items-start gap-sm">
              <input
                type="checkbox"
                checked={draft.globalShortcutEnabled}
                onChange={(event) => updateDraft("globalShortcutEnabled", event.target.checked)}
                disabled={saving}
                aria-describedby={`${titleId}-capture-hint`}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-body-md text-on-surface">
                  Open quick capture with {SHORTCUTS.quickCapture} from any app
                </span>
                <span
                  id={`${titleId}-capture-hint`}
                  className="text-body-sm text-on-surface-variant"
                >
                  Registers a system-wide shortcut that opens the small quick-capture window. The
                  tray menu always offers Quick capture, even when this is off.
                </span>
              </span>
            </label>
          </section>

          <section aria-labelledby={`${titleId}-updates`} className="flex flex-col gap-xs">
            <h3
              id={`${titleId}-updates`}
              className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
            >
              Updates
            </h3>
            <div className="flex items-center justify-between gap-md rounded-md border border-outline-variant bg-surface-container-low p-sm">
              <div className="min-w-0">
                <p className="font-mono text-mono-sm text-on-surface">
                  {updateStatus ? `Version ${updateStatus.currentVersion}` : "Version unavailable"}
                </p>
                <p className="mt-0.5 text-body-sm text-on-surface-variant">
                  {updateStatus?.configured
                    ? "StickyDev checks for updates when it starts. Updates are verified before they install."
                    : "Updates are not configured in this build."}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary shrink-0"
                onClick={onCheckForUpdates}
                disabled={!updateStatus?.configured || checkingForUpdates || saving}
              >
                <span
                  className={`material-symbols-outlined text-[16px] ${
                    checkingForUpdates ? "animate-spin" : ""
                  }`}
                  aria-hidden="true"
                >
                  {checkingForUpdates ? "progress_activity" : "system_update"}
                </span>
                {checkingForUpdates ? "Checking…" : "Check for updates"}
              </button>
            </div>
          </section>

          {error ? (
            <p
              role="alert"
              className="rounded-sm border border-error bg-error-container px-sm py-xs text-body-sm text-on-error-container"
            >
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end gap-sm border-t border-outline-variant px-md py-sm">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
