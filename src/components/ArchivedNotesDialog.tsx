import { useEffect, useId, useState } from "react";

import { DOT_BG } from "../lib/colors";
import { errorMessage } from "../lib/errors";
import { formatDateTime } from "../lib/format";
import { showNotice } from "../lib/notice";
import { titleOrFallback } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import type { Note } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface ArchivedNotesDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ArchivedNotesDialog({ open, onClose }: ArchivedNotesDialogProps) {
  const { notes, projects, updateNote, flushNote, deleteNote } = useWorkspace();
  const titleId = useId();
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActionError(null);
      setDeleteTarget(null);
      setDeleteError(null);
    }
  }, [open]);

  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const archived = notes
    .filter((note) => note.archivedAt !== null)
    .sort((a, b) => {
      const left = a.archivedAt ?? "";
      const right = b.archivedAt ?? "";
      return right.localeCompare(left) || b.id - a.id;
    });

  function restore(note: Note) {
    setActionError(null);
    updateNote(note.id, { archived: false }, true);
    flushNote(note.id);
    const projectName = projectNames.get(note.projectId);
    showNotice(
      projectName
        ? `Note "${titleOrFallback(note.title)}" restored to ${projectName}.`
        : `Note "${titleOrFallback(note.title)}" restored.`,
    );
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteNote(deleteTarget.id);
      setDeleteTarget(null);
      showNotice("Note moved to Recently deleted.");
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Modal open={open} onClose={onClose} labelledBy={titleId} className="w-[560px]">
        <div className="flex max-h-[min(640px,calc(100vh-64px))] flex-col">
          <header className="flex items-start gap-md border-b border-outline-variant p-lg">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high text-primary">
              <span className="material-symbols-outlined" aria-hidden="true">
                archive
              </span>
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-headline-md font-headline text-on-surface">
                Archived notes
              </h2>
              <p className="mt-xs text-body-sm text-on-surface-variant">
                Archived notes stay hidden from projects, note counts, and search. Restore a note to
                bring it back, or delete it to move it to Recently deleted.
              </p>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-md overflow-y-auto p-lg">
            {actionError ? (
              <p
                role="alert"
                className="rounded-md border border-outline-variant bg-surface-container-low px-md py-sm text-body-sm text-error"
              >
                {actionError}
              </p>
            ) : null}

            {archived.length === 0 ? (
              <div className="flex flex-col items-center gap-sm px-lg py-xl text-center">
                <span
                  className="material-symbols-outlined text-[36px] text-outline"
                  aria-hidden="true"
                >
                  archive
                </span>
                <p className="text-title-md text-on-surface">No archived notes</p>
                <p className="max-w-[340px] text-body-sm text-on-surface-variant">
                  Archive a note from its header to clear it out of the way without deleting it.
                </p>
              </div>
            ) : (
              <ul className="flex flex-col gap-sm">
                {archived.map((note) => {
                  const label = titleOrFallback(note.title);
                  return (
                    <li
                      key={note.id}
                      className="flex flex-wrap items-center justify-between gap-x-md gap-y-sm rounded-md border border-outline-variant bg-surface-container-low px-md py-sm"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-sm">
                        <span
                          aria-hidden="true"
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT_BG[note.color]}`}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-title-sm text-on-surface">{label}</p>
                          <p className="mt-0.5 truncate text-body-sm text-on-surface-variant">
                            In {projectNames.get(note.projectId) ?? "Unknown project"}
                            {note.archivedAt
                              ? ` · Archived ${formatDateTime(note.archivedAt)}`
                              : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-xs">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => restore(note)}
                          aria-label={`Restore note ${label}`}
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          className="rounded-[6px] px-sm py-1 text-label-md text-error transition-colors duration-100 ease-out hover:bg-error-container hover:text-on-error-container"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(note);
                          }}
                          aria-label={`Delete note ${label}`}
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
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
        open={deleteTarget !== null}
        title="Delete this note?"
        description={
          deleteTarget
            ? `"${titleOrFallback(deleteTarget.title)}" moves to Recently deleted along with its todos, code snippets, attachments, and commands. You can restore it from there or delete it permanently later.`
            : ""
        }
        confirmLabel="Delete note"
        tone="danger"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (deleting) {
            return;
          }
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </>
  );
}
