import { useCallback, useEffect, useId, useRef, useState } from "react";

import * as api from "../lib/api";
import { appNameFromPath, isAppKind, shellChipText, shellChipTitle } from "../lib/commands";
import { errorMessage } from "../lib/errors";
import { formatDateTime } from "../lib/format";
import { formatCount, titleOrFallback } from "../lib/text";
import type { CommandRun, Note, RunMode } from "../types";
import { Modal } from "./Modal";

interface CommandHistoryDialogProps {
  open: boolean;
  note: Note;
  onClose: () => void;
}

type LoadStatus = "loading" | "ready" | "error";

function runModeLabel(mode: RunMode): string {
  if (mode === "app") {
    return "Application";
  }
  return mode === "new-window" ? "New window" : "Terminal tab";
}

function runModeIcon(mode: RunMode): string {
  if (mode === "app") {
    return "apps";
  }
  return mode === "new-window" ? "open_in_new" : "terminal";
}

function runStatusLabel(run: CommandRun): string {
  switch (run.status) {
    case "running":
      return "Running";
    case "completed":
      return "Completed";
    case "stopped":
      return "Stopped";
    case "failed":
      return "Failed";
    case "launched":
      return "Launched";
  }
}

function runStatusClass(run: CommandRun): string {
  switch (run.status) {
    case "running":
      return "bg-primary-container text-on-primary-container";
    case "completed":
      return "bg-run-green-container text-on-run-green-container";
    case "failed":
      return "bg-error-container text-on-error-container";
    case "stopped":
      return "border border-outline-variant bg-surface-container-high text-on-surface-variant";
    case "launched":
      return "bg-secondary-container text-on-surface";
  }
}

function exitCodeLabel(run: CommandRun): string {
  if (run.exitCode !== null) {
    return `Exit code ${run.exitCode}`;
  }
  switch (run.status) {
    case "running":
      return "Exit code pending";
    case "launched":
      return run.runMode === "app" || isAppKind(run.kind)
        ? "Exit code unavailable for applications"
        : "Exit code unavailable in new windows";
    case "stopped":
      return "Exit code unavailable (stopped)";
    default:
      return "Exit code unavailable";
  }
}

function runTitle(run: CommandRun): string {
  const title = run.title.trim();
  if (title.length > 0) {
    return title;
  }
  if (isAppKind(run.kind)) {
    return appNameFromPath(run.appPath || run.commandText);
  }
  const first = run.commandText
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0)
    ?.trim();
  return first && first.length > 0 ? first : "Command run";
}

function HistoryItem({ run }: { run: CommandRun }) {
  const title = runTitle(run);
  const app = isAppKind(run.kind);
  return (
    <li className="flex flex-col gap-xs rounded-md border border-outline-variant bg-surface-container-low p-sm">
      <div className="flex flex-wrap items-start justify-between gap-xs">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-title-sm text-on-surface" title={title}>
            {title}
          </h3>
          <div className="mt-xs flex flex-wrap items-center gap-xs text-label-sm text-on-surface-variant">
            {app ? (
              <span
                title="Application"
                className="rounded-sm bg-secondary-container px-xs py-0.5 font-mono text-mono-sm text-on-surface"
              >
                app
              </span>
            ) : (
              <span
                title={shellChipTitle(run.shell, run.wslDistro)}
                className={`rounded-sm px-xs py-0.5 font-mono text-mono-sm ${
                  run.shell === "wsl"
                    ? "bg-secondary-container text-on-surface"
                    : "bg-primary-container text-on-primary-container"
                }`}
              >
                {shellChipText(run.shell, run.wslDistro, true)}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                {runModeIcon(run.runMode)}
              </span>
              {runModeLabel(run.runMode)}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-xs">
          <span
            className={`rounded-sm px-xs py-0.5 font-label text-label-sm ${runStatusClass(run)}`}
          >
            {runStatusLabel(run)}
          </span>
        </div>
      </div>

      {app ? (
        <div className="flex items-start gap-1 text-body-sm text-on-surface-variant">
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
            apps
          </span>
          <span className="min-w-0 break-all font-mono text-mono-sm">{run.appPath}</span>
        </div>
      ) : (
        <>
          <div className="flex items-start gap-1 text-body-sm text-on-surface-variant">
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              folder
            </span>
            <span className="min-w-0 break-all font-mono text-mono-sm">{run.cwd}</span>
          </div>

          <div className="flex flex-wrap items-center gap-x-md gap-y-0.5 text-body-sm text-on-surface-variant">
            <span>Started {formatDateTime(run.startedAt)}</span>
            {run.endedAt ? (
              <span>Ended {formatDateTime(run.endedAt)}</span>
            ) : run.status === "running" ? (
              <span>Still running</span>
            ) : run.status === "launched" ? (
              <span>Opened outside StickyDev</span>
            ) : null}
            <span
              className={
                run.exitCode !== null && run.exitCode !== 0
                  ? "font-label text-error"
                  : "font-label text-on-surface"
              }
            >
              {exitCodeLabel(run)}
            </span>
          </div>

          <div className="rounded-sm border border-outline-variant bg-surface-container-lowest px-sm py-xs">
            <code className="block max-h-[120px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-mono-sm text-on-surface">
              {run.commandText}
            </code>
          </div>
        </>
      )}

      {app ? (
        <div className="flex flex-wrap items-center gap-x-md gap-y-0.5 text-body-sm text-on-surface-variant">
          <span>Started {formatDateTime(run.startedAt)}</span>
          {run.endedAt ? (
            <span>Ended {formatDateTime(run.endedAt)}</span>
          ) : run.status === "running" ? (
            <span>Still running</span>
          ) : run.status === "launched" ? (
            <span>Opened outside StickyDev</span>
          ) : null}
          <span
            className={
              run.exitCode !== null && run.exitCode !== 0
                ? "font-label text-error"
                : "font-label text-on-surface"
            }
          >
            {exitCodeLabel(run)}
          </span>
        </div>
      ) : null}

      {run.envVars.length > 0 ? (
        <div className="flex flex-wrap items-baseline gap-x-sm gap-y-0.5 text-body-sm">
          <span className="text-on-surface-variant">Environment</span>
          {run.envVars.map((item, index) => (
            <span
              key={`${item.key}-${index}`}
              className="inline-flex break-all font-mono text-mono-sm text-on-surface"
            >
              <span className="text-primary">{item.key}</span>
              <span>=</span>
              <span>{item.value.length > 0 ? item.value : "(empty)"}</span>
            </span>
          ))}
        </div>
      ) : null}
    </li>
  );
}

export function CommandHistoryDialog({ open, note, onClose }: CommandHistoryDialogProps) {
  const titleId = useId();
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [runs, setRuns] = useState<CommandRun[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const tokenRef = useRef(0);

  const loadRuns = useCallback(async () => {
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    setStatus("loading");
    setLoadError(null);
    try {
      const next = await api.listCommandRuns(note.id);
      if (tokenRef.current !== token) {
        return;
      }
      setRuns(next);
      setStatus("ready");
    } catch (error) {
      if (tokenRef.current !== token) {
        return;
      }
      setLoadError(errorMessage(error));
      setStatus("error");
    }
  }, [note.id]);

  useEffect(() => {
    if (!open) {
      return;
    }
    void loadRuns();
    return () => {
      tokenRef.current += 1;
    };
  }, [open, loadRuns]);

  const loading = status === "loading";

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="w-[720px] max-w-[calc(100vw-32px)]"
      closeOnBackdrop
    >
      <div className="flex flex-col">
        <header className="flex items-center justify-between gap-sm border-b border-outline-variant px-md py-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              history
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="text-title-md font-headline text-on-surface">
                Command history
              </h2>
              <p className="truncate text-body-sm text-on-surface-variant">
                {titleOrFallback(note.title)}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-xs">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadRuns()}
              disabled={loading}
            >
              <span
                className={`material-symbols-outlined text-[16px] ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              >
                {loading ? "progress_activity" : "refresh"}
              </span>
              {loading ? "Loading…" : "Refresh"}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Close command history"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </header>

        <div className="max-h-[min(620px,calc(100vh-200px))] overflow-y-auto px-md py-md">
          {status === "loading" ? (
            <div
              role="status"
              className="flex items-center justify-center gap-sm rounded-md border border-outline-variant bg-surface-container-low px-md py-lg text-body-sm text-on-surface-variant"
            >
              <span
                className="material-symbols-outlined animate-spin text-[18px]"
                aria-hidden="true"
              >
                progress_activity
              </span>
              Loading command history…
            </div>
          ) : status === "error" ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-sm rounded-md border border-error bg-error-container px-sm py-xs text-body-sm text-on-error-container"
            >
              <p className="min-w-0 break-words">
                {loadError ?? "Could not load command history."}
              </p>
              <button
                type="button"
                className="btn btn-secondary shrink-0"
                onClick={() => void loadRuns()}
              >
                Retry
              </button>
            </div>
          ) : runs.length === 0 ? (
            <div className="flex flex-col items-center gap-sm rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-lg text-center">
              <span
                className="material-symbols-outlined text-[28px] text-outline"
                aria-hidden="true"
              >
                history
              </span>
              <h3 className="text-title-sm font-headline text-on-surface">No runs recorded yet</h3>
              <p className="max-w-[420px] text-body-sm text-on-surface-variant">
                Commands and applications you run from this note appear here with their type, run
                mode, timestamps, and exit code when available.
              </p>
            </div>
          ) : (
            <>
              <p className="mb-sm text-body-sm text-on-surface-variant">
                {formatCount(runs.length, "run")} recorded, newest first. New window and application
                runs do not report an exit code.
              </p>
              <ol className="flex flex-col gap-sm">
                {runs.map((run) => (
                  <HistoryItem key={run.id} run={run} />
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
