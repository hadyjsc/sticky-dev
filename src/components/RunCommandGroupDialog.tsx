import { useId } from "react";

import { isAppKind, shellChipText, shellChipTitle } from "../lib/commands";
import { isModKey, SHORTCUTS } from "../lib/shortcuts";
import { formatCount } from "../lib/text";
import type { Command, CommandGroup, Note, RunMode } from "../types";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface RunCommandGroupDialogProps {
  group: CommandGroup | null;
  commands: Command[];
  mode: RunMode;
  note: Note;
  busy: boolean;
  busyLabel?: string | null;
  trustChecked: boolean;
  onTrustChange: (checked: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function RunCommandGroupDialog({
  group,
  commands,
  mode,
  note,
  busy,
  busyLabel = null,
  trustChecked,
  onTrustChange,
  onCancel,
  onConfirm,
}: RunCommandGroupDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const appMode = mode === "app";
  const newWindow = !appMode && mode === "new-window";
  const hasApp = commands.some((command) => isAppKind(command.kind));

  function handleClose() {
    if (!busy) {
      onCancel();
    }
  }

  const runButtonLabel = busy
    ? (busyLabel ??
      (appMode ? "Launching group…" : newWindow ? "Opening group…" : "Starting group…"))
    : appMode
      ? "Launch group"
      : newWindow
        ? "Run group in new window"
        : "Run group";

  const description = appMode
    ? "Each application starts after the previous one launches. If a step fails, later steps do not start."
    : hasApp
      ? newWindow
        ? "Each shell step opens a new window after the previous step finishes. Application steps open outside StickyDev. If a step fails, later steps do not start and anything already opened stays open."
        : "Each shell step opens a terminal tab after the previous step finishes. Application steps open outside StickyDev. If a step fails, later steps do not start and anything already opened stays open."
      : newWindow
        ? "Each step opens a new window after the previous window finishes opening. If a step fails, later steps do not start and terminals already opened stay open."
        : "Each step opens a terminal tab after the previous tab finishes opening. If a step fails, later steps do not start and terminals already opened stay open.";

  return (
    <Modal
      open={group !== null}
      onClose={handleClose}
      labelledBy={titleId}
      describedBy={bodyId}
      role="alertdialog"
      className="w-[560px]"
      closeOnBackdrop
    >
      {group ? (
        <div
          className="flex max-h-[calc(100vh-48px)] flex-col gap-md p-lg"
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
              <span
                className="material-symbols-outlined text-title-lg text-primary"
                aria-hidden="true"
              >
                playlist_play
              </span>
              <h2 id={titleId} className="truncate text-title-lg font-headline text-on-surface">
                {appMode ? "Launch this command group?" : "Run this command group?"}
              </h2>
            </div>
            <span className="shrink-0 rounded-sm bg-primary-container px-xs py-0.5 font-mono text-mono-sm text-on-primary-container">
              {formatCount(commands.length, "step")}
            </span>
          </header>

          <div id={bodyId} className="flex min-h-0 flex-1 flex-col gap-sm overflow-y-auto">
            <p className="truncate text-label-lg text-on-surface" title={group.title}>
              {group.title}
            </p>
            <p className="text-body-sm text-on-surface-variant">{description}</p>
            <ol aria-label="Commands in sequence" className="flex flex-col gap-xs">
              {commands.map((command, index) => {
                const title = command.title.trim();
                const app = isAppKind(command.kind);
                return (
                  <li
                    key={command.id}
                    className="flex flex-col gap-xs rounded-md border border-outline-variant bg-surface-container-low p-sm"
                  >
                    <div className="flex flex-wrap items-center gap-xs">
                      <span className="w-5 shrink-0 text-right font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {index + 1}.
                      </span>
                      {app && command.appIcon ? (
                        <img
                          src={command.appIcon}
                          alt=""
                          width={18}
                          height={18}
                          className="h-[18px] w-[18px] shrink-0 rounded-sm object-contain"
                        />
                      ) : null}
                      {title.length > 0 ? (
                        <span
                          className="min-w-0 truncate text-label-lg text-on-surface"
                          title={title}
                        >
                          {title}
                        </span>
                      ) : null}
                      {app ? (
                        <span className="rounded-sm bg-secondary-container px-xs py-0.5 font-mono text-mono-sm text-on-surface">
                          app
                        </span>
                      ) : (
                        <span
                          title={shellChipTitle(command.shell, command.wslDistro)}
                          className={`rounded-sm px-xs py-0.5 font-mono text-mono-sm ${
                            command.shell === "wsl"
                              ? "bg-secondary-container text-on-surface"
                              : "bg-primary-container text-on-primary-container"
                          }`}
                        >
                          {shellChipText(command.shell, command.wslDistro, true)}
                        </span>
                      )}
                    </div>
                    {app ? (
                      <div className="flex items-start gap-xs pl-7 text-on-surface-variant">
                        <span
                          className="material-symbols-outlined text-label-md"
                          aria-hidden="true"
                        >
                          apps
                        </span>
                        <span className="min-w-0 break-all font-mono text-mono-sm">
                          {command.appPath}
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start gap-xs pl-7 text-on-surface-variant">
                          <span
                            className="material-symbols-outlined text-label-md"
                            aria-hidden="true"
                          >
                            folder
                          </span>
                          <span className="min-w-0 break-all font-mono text-mono-sm">
                            {command.cwd}
                          </span>
                        </div>
                        <code className="ml-7 block max-h-[120px] overflow-y-auto whitespace-pre-wrap break-words rounded-sm bg-surface-container-lowest p-xs font-mono text-mono-sm text-on-surface">
                          {command.commandText}
                        </code>
                      </>
                    )}
                    {command.envVars.length > 0 ? (
                      <section
                        aria-label={`Environment variables for step ${index + 1}`}
                        className="ml-7 rounded-sm border border-outline-variant bg-surface-container-lowest p-xs"
                      >
                        <dl className="flex flex-col gap-0.5">
                          {command.envVars.map((item, itemIndex) => (
                            <div
                              key={`${item.key}-${itemIndex}`}
                              className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-sm font-mono text-mono-sm"
                            >
                              <dt className="break-all text-primary">{item.key}</dt>
                              <dd className="min-w-0 break-all whitespace-pre-wrap text-on-surface">
                                {item.value.length > 0 ? item.value : "(empty)"}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </section>
                    ) : null}
                  </li>
                );
              })}
            </ol>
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
                    Skip this dialog when you click Run in this note. Commands still never start on
                    their own.
                  </span>
                </span>
              </label>
            ) : null}
          </div>

          <footer className="flex items-center justify-end gap-sm pt-xs">
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
              Cancel
              <Kbd>{SHORTCUTS.escape}</Kbd>
            </button>
            <button type="button" className="btn btn-run" onClick={onConfirm} disabled={busy}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                {appMode ? "launch" : "playlist_play"}
              </span>
              <span>{runButtonLabel}</span>
              <Kbd>{SHORTCUTS.run}</Kbd>
            </button>
          </footer>
        </div>
      ) : null}
    </Modal>
  );
}
