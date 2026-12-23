import { useCallback, useEffect, useId, useRef, useState } from "react";

import * as api from "../lib/api";
import { DOT_BG } from "../lib/colors";
import { errorMessage } from "../lib/errors";
import { formatDateTime } from "../lib/format";
import { showNotice } from "../lib/notice";
import { formatCount, titleOrFallback } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import type { TrashData } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

type LoadStatus = "loading" | "ready" | "error";

interface PurgeTarget {
  kind: "project" | "note";
  id: number;
  label: string;
}

interface TrashDialogProps {
  open: boolean;
  onClose: () => void;
}

export function TrashDialog({ open, onClose }: TrashDialogProps) {
  const { refresh } = useWorkspace();
  const titleId = useId();
  const projectsHeadingId = useId();
  const notesHeadingId = useId();
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [data, setData] = useState<TrashData>({ projects: [], notes: [] });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<PurgeTarget | null>(null);
  const [purging, setPurging] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const loadTokenRef = useRef(0);

  const loadTrash = useCallback(async (quiet = false) => {
    const token = loadTokenRef.current + 1;
    loadTokenRef.current = token;
    if (!quiet) {
      setStatus("loading");
    }
    setLoadError(null);
    try {
      const next = await api.listTrash();
      if (loadTokenRef.current !== token) {
        return;
      }
      setData(next);
      setStatus("ready");
    } catch (error) {
      if (loadTokenRef.current !== token) {
        return;
      }
      setLoadError(errorMessage(error));
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    setActionError(null);
    setBusyKey(null);
    setPurgeTarget(null);
    setPurgeError(null);
    void loadTrash();
  }, [open, loadTrash]);

  async function handleRestore(kind: "project" | "note", id: number, label: string) {
    const key = `${kind}-${id}`;
    if (busyKey !== null) {
      return;
    }
    setBusyKey(key);
    setActionError(null);
    try {
      if (kind === "project") {
        await api.restoreProject(id);
      } else {
        await api.restoreNote(id);
      }
      await refresh();
      showNotice(kind === "project" ? `Project "${label}" restored.` : `Note "${label}" restored.`);
      await loadTrash(true);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyKey(null);
    }
  }

  async function confirmPurge() {
    if (!purgeTarget || purging) {
      return;
    }
    setPurging(true);
    setPurgeError(null);
    try {
      if (purgeTarget.kind === "project") {
        await api.purgeProject(purgeTarget.id);
      } else {
        await api.purgeNote(purgeTarget.id);
      }
      setPurgeTarget(null);
      showNotice(
        purgeTarget.kind === "project"
          ? "Project permanently deleted."
          : "Note permanently deleted.",
      );
      await loadTrash(true);
    } catch (error) {
      setPurgeError(errorMessage(error));
    } finally {
      setPurging(false);
    }
  }

  const hasProjects = data.projects.length > 0;
  const hasNotes = data.notes.length > 0;
  const rowBusy = busyKey !== null;

  return (
    <>
      <Modal open={open} onClose={onClose} labelledBy={titleId} className="w-[560px]">
        <div className="flex max-h-[min(680px,calc(100vh-64px))] flex-col">
          <header className="flex items-start gap-md border-b border-outline-variant p-lg">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high text-primary">
              <span className="material-symbols-outlined" aria-hidden="true">
                restore_from_trash
              </span>
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-headline-md font-headline text-on-surface">
                Recently deleted
              </h2>
              <p className="mt-xs text-body-sm text-on-surface-variant">
                Deleted projects and notes stay here until you restore them or delete them
                permanently.
              </p>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-md overflow-y-auto p-lg">
            {status === "loading" ? (
              <div
                role="status"
                className="flex items-center justify-center gap-sm py-xl text-body-sm text-on-surface-variant"
              >
                <span
                  className="material-symbols-outlined animate-spin text-[18px]"
                  aria-hidden="true"
                >
                  progress_activity
                </span>
                Loading recently deleted items…
              </div>
            ) : status === "error" ? (
              <div
                role="alert"
                className="flex flex-col items-start gap-sm rounded-md border border-outline-variant bg-surface-container-low p-md"
              >
                <p className="text-body-sm text-error">{loadError}</p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void loadTrash()}
                >
                  Try again
                </button>
              </div>
            ) : !hasProjects && !hasNotes ? (
              <div className="flex flex-col items-center gap-sm px-lg py-xl text-center">
                <span
                  className="material-symbols-outlined text-[36px] text-outline"
                  aria-hidden="true"
                >
                  restore_from_trash
                </span>
                <p className="text-title-md text-on-surface">Nothing deleted yet.</p>
                <p className="max-w-[320px] text-body-sm text-on-surface-variant">
                  When you delete a project or note, it moves here so you can restore it.
                </p>
              </div>
            ) : (
              <>
                {actionError ? (
                  <p
                    role="alert"
                    className="rounded-md border border-outline-variant bg-surface-container-low px-md py-sm text-body-sm text-error"
                  >
                    {actionError}
                  </p>
                ) : null}

                {hasProjects ? (
                  <section aria-labelledby={projectsHeadingId} className="flex flex-col gap-sm">
                    <h3
                      id={projectsHeadingId}
                      className="flex items-center gap-sm text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
                    >
                      Projects
                      <span className="font-mono text-mono-sm tracking-normal tabular-nums">
                        {data.projects.length}
                      </span>
                    </h3>
                    <ul className="flex flex-col gap-sm">
                      {data.projects.map((item) => {
                        const restoring = busyKey === `project-${item.id}`;
                        return (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-x-md gap-y-sm rounded-md border border-outline-variant bg-surface-container-low px-md py-sm"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-sm">
                              <span
                                aria-hidden="true"
                                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT_BG[item.color]}`}
                              />
                              <div className="min-w-0">
                                <p className="truncate text-title-sm text-on-surface">
                                  {item.name}
                                </p>
                                <p className="mt-0.5 text-body-sm text-on-surface-variant">
                                  {formatCount(item.noteCount, "note")} · Deleted{" "}
                                  {formatDateTime(item.deletedAt)}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-xs">
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => void handleRestore("project", item.id, item.name)}
                                disabled={rowBusy}
                                aria-busy={restoring || undefined}
                                aria-label={`Restore project ${item.name}`}
                              >
                                {restoring ? "Restoring…" : "Restore"}
                              </button>
                              <button
                                type="button"
                                className="rounded-[6px] px-sm py-1 text-label-md text-error transition-colors duration-100 ease-out hover:bg-error-container hover:text-on-error-container disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => {
                                  setPurgeError(null);
                                  setPurgeTarget({
                                    kind: "project",
                                    id: item.id,
                                    label: item.name,
                                  });
                                }}
                                disabled={rowBusy}
                                aria-label={`Delete project ${item.name} permanently`}
                              >
                                Delete permanently
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ) : null}

                {hasNotes ? (
                  <section aria-labelledby={notesHeadingId} className="flex flex-col gap-sm">
                    <h3
                      id={notesHeadingId}
                      className="flex items-center gap-sm text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
                    >
                      Notes
                      <span className="font-mono text-mono-sm tracking-normal tabular-nums">
                        {data.notes.length}
                      </span>
                    </h3>
                    <ul className="flex flex-col gap-sm">
                      {data.notes.map((item) => {
                        const label = titleOrFallback(item.title);
                        const restoring = busyKey === `note-${item.id}`;
                        return (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-x-md gap-y-sm rounded-md border border-outline-variant bg-surface-container-low px-md py-sm"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-sm">
                              <span
                                aria-hidden="true"
                                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT_BG[item.color]}`}
                              />
                              <div className="min-w-0">
                                <p className="truncate text-title-sm text-on-surface">{label}</p>
                                <p className="mt-0.5 truncate text-body-sm text-on-surface-variant">
                                  In {item.projectName} · Deleted {formatDateTime(item.deletedAt)}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-xs">
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => void handleRestore("note", item.id, label)}
                                disabled={rowBusy}
                                aria-busy={restoring || undefined}
                                aria-label={`Restore note ${label}`}
                              >
                                {restoring ? "Restoring…" : "Restore"}
                              </button>
                              <button
                                type="button"
                                className="rounded-[6px] px-sm py-1 text-label-md text-error transition-colors duration-100 ease-out hover:bg-error-container hover:text-on-error-container disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => {
                                  setPurgeError(null);
                                  setPurgeTarget({ kind: "note", id: item.id, label });
                                }}
                                disabled={rowBusy}
                                aria-label={`Delete note ${label} permanently`}
                              >
                                Delete permanently
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ) : null}
              </>
            )}
          </div>

          <footer className="flex justify-end border-t border-outline-variant p-lg pt-md">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Close
              <Kbd>Esc</Kbd>
            </button>
          </footer>
        </div>
      </Modal>

      <ConfirmDialog
        open={purgeTarget !== null}
        title={purgeTarget ? `Delete "${purgeTarget.label}" permanently?` : "Delete permanently?"}
        description={
          purgeTarget
            ? `"${purgeTarget.label}" and everything inside it will be deleted permanently, including stored copies of attachments. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete permanently"
        icon="delete"
        tone="danger"
        busy={purging}
        error={purgeError}
        onCancel={() => {
          if (purging) {
            return;
          }
          setPurgeTarget(null);
          setPurgeError(null);
        }}
        onConfirm={() => {
          void confirmPurge();
        }}
      />
    </>
  );
}
