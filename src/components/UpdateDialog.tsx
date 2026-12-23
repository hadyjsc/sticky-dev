import { useId, type ReactNode } from "react";

import { formatBytes } from "../lib/format";
import { SHORTCUTS } from "../lib/shortcuts";
import type { UpdateFlowState } from "../state/updater";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface UpdateDialogProps {
  state: UpdateFlowState;
  onDownload: () => void;
  onInstall: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

const BUSY_KINDS = new Set(["checking", "downloading", "installing"]);

function progressSummary(downloaded: number, total: number | null, verifying: boolean): string {
  if (verifying) {
    return "Verifying the update signature…";
  }
  if (total !== null && total > 0) {
    const percent = Math.min(100, Math.floor((downloaded / total) * 100));
    return `${formatBytes(downloaded)} of ${formatBytes(total)} downloaded (${percent}%).`;
  }
  if (downloaded > 0) {
    return `${formatBytes(downloaded)} downloaded.`;
  }
  return "Starting download…";
}

export function UpdateDialog({
  state,
  onDownload,
  onInstall,
  onRetry,
  onDismiss,
}: UpdateDialogProps) {
  const titleId = useId();
  const bodyId = useId();

  if (state.kind === "closed") {
    return (
      <Modal open={false} onClose={onDismiss} labelledBy={titleId}>
        {null}
      </Modal>
    );
  }

  const busy = BUSY_KINDS.has(state.kind);
  const handleClose = () => {
    if (!busy) {
      onDismiss();
    }
  };

  let icon = "system_update";
  let iconClass = "text-primary";
  let iconSpin = false;
  let title = "Update available";
  let summary = "";
  let content: ReactNode = null;
  let footer: ReactNode = null;

  switch (state.kind) {
    case "checking": {
      icon = "sync";
      iconSpin = true;
      title = "Checking for updates";
      summary = "Looking for a newer StickyDev release.";
      break;
    }
    case "up-to-date": {
      icon = "check_circle";
      title = "StickyDev is up to date";
      summary = state.currentVersion
        ? `Version ${state.currentVersion} is the latest release.`
        : "You have the latest release.";
      footer = (
        <button type="button" className="btn btn-primary" onClick={onDismiss}>
          Close
          <Kbd>{SHORTCUTS.escape}</Kbd>
        </button>
      );
      break;
    }
    case "available": {
      icon = "download";
      title = "Update available";
      summary = `Version ${state.info.version} is available. You have version ${state.info.currentVersion}.`;
      const notes = state.info.notes?.trim();
      content = (
        <>
          {notes ? (
            <div className="rounded-md border border-outline-variant bg-surface-container-lowest p-md">
              <p className="text-label-sm tracking-[0.08em] text-on-surface-variant uppercase">
                Release notes
              </p>
              <p className="mt-xs max-h-[180px] overflow-y-auto whitespace-pre-wrap break-words text-body-sm text-on-surface">
                {notes}
              </p>
            </div>
          ) : null}
          <p className="text-body-sm text-on-surface-variant">
            StickyDev downloads the signed update first, then asks before installing and restarting.
            A backup is saved before install.
          </p>
        </>
      );
      footer = (
        <>
          <button type="button" className="btn btn-secondary" onClick={onDismiss}>
            Not now
            <Kbd>{SHORTCUTS.escape}</Kbd>
          </button>
          <button type="button" className="btn btn-primary" onClick={onDownload}>
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              download
            </span>
            Download update
          </button>
        </>
      );
      break;
    }
    case "downloading": {
      icon = "download";
      iconSpin = !state.verifying;
      title = "Downloading update";
      summary = `Downloading StickyDev ${state.info.version}.`;
      const progressText = progressSummary(state.downloaded, state.total, state.verifying);
      content = (
        <div className="flex flex-col gap-xs">
          <progress
            className="update-progress"
            aria-label="Update download progress"
            aria-valuetext={progressText}
            max={state.total !== null && state.total > 0 ? state.total : undefined}
            value={
              state.total !== null && state.total > 0
                ? Math.min(state.downloaded, state.total)
                : undefined
            }
          />
          <p className="text-body-sm text-on-surface-variant">{progressText}</p>
        </div>
      );
      break;
    }
    case "ready": {
      icon = "restart_alt";
      title = "Ready to install";
      summary = `StickyDev ${state.info.version} is downloaded and verified.`;
      content = (
        <div className="flex flex-col gap-xs rounded-md border border-outline-variant bg-surface-container-low p-md text-body-sm text-on-surface-variant">
          <p>
            Version {state.info.version} · {formatBytes(state.sizeBytes)}
          </p>
          <p>
            StickyDev saves a pre-update backup, then closes and reopens to finish installing. The
            backup stays in your backups folder.
          </p>
        </div>
      );
      footer = (
        <>
          <button type="button" className="btn btn-secondary" onClick={onDismiss}>
            Not now
            <Kbd>{SHORTCUTS.escape}</Kbd>
          </button>
          <button type="button" className="btn btn-primary" onClick={onInstall}>
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              restart_alt
            </span>
            Install and restart
          </button>
        </>
      );
      break;
    }
    case "installing": {
      icon = "restart_alt";
      iconSpin = true;
      title = "Installing update";
      summary = `Saving a backup and installing StickyDev ${state.info.version}.`;
      content = (
        <p className="text-body-sm text-on-surface-variant">
          StickyDev hands off to the installer and reopens when installation finishes.
        </p>
      );
      break;
    }
    case "error": {
      icon = "error";
      iconClass = "text-error";
      if (state.phase === "check") {
        title = "Could not check for updates";
        summary = "The update check did not finish.";
      } else if (state.phase === "download") {
        title = "Could not download the update";
        summary = "The update was not installed.";
      } else {
        title = "Could not install the update";
        summary = state.info
          ? `StickyDev is still on version ${state.info.currentVersion}.`
          : "The update was not installed.";
      }
      content = (
        <p
          role="alert"
          className="rounded-sm border border-error bg-error-container px-sm py-xs text-body-sm text-on-error-container"
        >
          {state.message}
        </p>
      );
      const retryLabel =
        state.phase === "check"
          ? "Check again"
          : state.phase === "download"
            ? "Try download again"
            : "Try install again";
      footer = (
        <>
          <button type="button" className="btn btn-secondary" onClick={onDismiss}>
            Close
            <Kbd>{SHORTCUTS.escape}</Kbd>
          </button>
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              refresh
            </span>
            {retryLabel}
          </button>
        </>
      );
      break;
    }
  }

  return (
    <Modal
      open
      onClose={handleClose}
      labelledBy={titleId}
      describedBy={bodyId}
      className="w-[520px] max-w-[calc(100vw-32px)]"
    >
      <div className="flex flex-col gap-md p-lg">
        <header className="flex items-start gap-md">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high">
            <span
              className={`material-symbols-outlined ${iconClass} ${iconSpin ? "animate-spin" : ""}`}
              aria-hidden="true"
            >
              {icon}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-title-lg font-headline text-on-surface">
              {title}
            </h2>
            <p id={bodyId} className="mt-xs text-body-md text-on-surface-variant">
              {summary}
            </p>
          </div>
        </header>
        {content ? <div className="flex flex-col gap-sm">{content}</div> : null}
        {footer ? (
          <footer className="flex items-center justify-end gap-sm pt-xs">{footer}</footer>
        ) : null}
      </div>
    </Modal>
  );
}
