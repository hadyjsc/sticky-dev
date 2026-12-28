import { useId } from "react";

import { shellChipText, shellChipTitle } from "../lib/commands";
import { isModKey, SHORTCUTS } from "../lib/shortcuts";
import type { Command, Note, RunMode } from "../types";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

export type { RunMode } from "../types";

interface RunCommandDialogProps {
  command: Command | null;
  mode: RunMode;
  note: Note;
  busy: boolean;
  error: string | null;
  trustChecked: boolean;
  onTrustChange: (checked: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function RunCommandDialog({
  command,
  mode,
  note,
  busy,
  error,
  trustChecked,
  onTrustChange,
  onCancel,
  onConfirm,
}: RunCommandDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const app = command?.kind === "app";
  const newWindow = !app && mode === "new-window";

  function handleClose() {
    if (!busy) {
      onCancel();
    }
  }

  return (
    <Modal
      open={command !== null}
      onClose={handleClose}
      labelledBy={titleId}
      describedBy={bodyId}
      role="alertdialog"
      className="w-[512px]"
      closeOnBackdrop
    >
      {command ? (
        <div
          className="flex flex-col gap-md p-lg"
          onKeyDown={(event) => {
            if (isModKey(event) && event.key === "Enter") {
              event.preventDefault();
              if (!busy) {
                onConfirm();
              }
            }
          }}
        >
          <header className="flex items-center justify-between gap-sm">
            <div className="flex min-w-0 items-center gap-sm">
              {app && command.appIcon ? (
                <img
                  src={command.appIcon}
                  alt=""
                  width={24}
                  height={24}
                  className="h-6 w-6 shrink-0 rounded-sm object-contain"
                />
              ) : (
                <span
                  className="material-symbols-outlined text-title-lg text-primary"
                  aria-hidden="true"
                >
                  {app ? "apps" : newWindow ? "open_in_new" : "terminal"}
                </span>
              )}
              <h2 id={titleId} className="truncate text-title-lg font-headline text-on-surface">
                {app ? "Launch this application?" : "Run this command?"}
              </h2>
            </div>
            {app ? (
              <span className="shrink-0 rounded-sm bg-secondary-container px-xs py-0.5 font-mono text-mono-sm text-on-surface">
                app
              </span>
            ) : (
              <span
                title={shellChipTitle(command.shell, command.wslDistro)}
                className={`shrink-0 rounded-sm px-xs py-0.5 font-mono text-mono-sm ${
                  command.shell === "wsl"
                    ? "bg-secondary-container text-on-surface"
                    : "bg-primary-container text-on-primary-container"
                }`}
              >
                {shellChipText(command.shell, command.wslDistro, true)}
              </span>
            )}
          </header>

          <div id={bodyId} className="flex flex-col gap-sm">
            {command.title.trim() ? (
              <p className="text-label-lg text-on-surface">{command.title.trim()}</p>
            ) : null}
            {app ? (
              <div className="flex items-start gap-xs text-on-surface-variant">
                <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                  apps
                </span>
                <span className="min-w-0 break-all font-mono text-mono-sm">{command.appPath}</span>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-xs text-on-surface-variant">
                  <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                    folder
                  </span>
                  <span className="min-w-0 break-all font-mono text-mono-sm">{command.cwd}</span>
                </div>
                <div className="rounded-md border border-outline-variant bg-surface-container-lowest p-md">
                  <code className="block max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-mono-md text-on-surface">
                    {command.commandText}
                  </code>
                </div>
              </>
            )}
            {command.envVars.length > 0 ? (
              <section
                aria-label="Environment variables"
                className="rounded-md border border-outline-variant bg-surface-container-low p-sm"
              >
                <div className="flex items-center gap-xs text-label-md text-on-surface">
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    variable_add
                  </span>
                  <span>Environment variables</span>
                </div>
                <dl className="mt-xs flex flex-col gap-0.5">
                  {command.envVars.map((item, index) => (
                    <div
                      key={`${item.key}-${index}`}
                      className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-sm font-mono text-mono-sm"
                    >
                      <dt className="break-all text-primary">{item.key}</dt>
                      <dd className="min-w-0 break-all whitespace-pre-wrap text-on-surface">
                        {item.value.length > 0 ? item.value : "(empty)"}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-xs text-body-sm text-on-surface-variant">
                  {app
                    ? "Passed to the application process."
                    : "Passed to the process environment. Not added to the command text."}
                </p>
              </section>
            ) : null}
            <p className="text-body-sm text-on-surface-variant">
              {app
                ? "The application opens outside StickyDev from its saved path. The note stays open."
                : newWindow
                  ? "A new window opens outside StickyDev and runs the command there."
                  : "Output will stream to a new tab in the bottom terminal dock."}
            </p>
            {!note.trustedForCommands ? (
              <label className="mt-xs flex cursor-pointer items-start gap-sm rounded-md border border-outline-variant bg-surface-container-low p-sm">
                <input
                  type="checkbox"
                  checked={trustChecked}
                  onChange={(event) => onTrustChange(event.target.checked)}
                  disabled={busy}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-label-lg text-on-surface">Trust this note</span>
                  <span className="text-body-sm text-on-surface-variant">
                    Skip this dialog when you click {app ? "Launch" : "Run"} in this note.{" "}
                    {app ? "Applications" : "Commands"} still never start on their own.
                  </span>
                </span>
              </label>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="text-body-sm text-error">
              {error}
            </p>
          ) : null}

          <footer className="flex items-center justify-end gap-sm pt-xs">
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
              Cancel
              <Kbd>{SHORTCUTS.escape}</Kbd>
            </button>
            <button type="button" className="btn btn-run" onClick={onConfirm} disabled={busy}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                {app ? "launch" : "play_arrow"}
              </span>
              <span>
                {busy
                  ? app
                    ? "Launching…"
                    : newWindow
                      ? "Opening…"
                      : "Starting…"
                  : app
                    ? "Launch"
                    : newWindow
                      ? "Run in new window"
                      : "Run"}
              </span>
              <Kbd>{SHORTCUTS.run}</Kbd>
            </button>
          </footer>
        </div>
      ) : null}
    </Modal>
  );
}
