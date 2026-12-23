import { useEffect, useId, useState, type FormEvent } from "react";

import { DOT_BG } from "../lib/colors";
import { titleOrFallback } from "../lib/text";
import type { Note, Project } from "../types";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface MoveNoteDialogProps {
  open: boolean;
  note: Note;
  projects: Project[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (projectId: number) => void;
}

export function MoveNoteDialog({
  open,
  note,
  projects,
  busy,
  error,
  onCancel,
  onConfirm,
}: MoveNoteDialogProps) {
  const titleId = useId();
  const groupName = useId();
  const [targetId, setTargetId] = useState<number | null>(null);

  useEffect(() => {
    if (open) {
      setTargetId(null);
    }
  }, [open, note.id]);

  const destinations = projects.filter(
    (project) => project.id !== note.projectId && project.deletedAt === null,
  );
  const noteTitle = titleOrFallback(note.title);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || targetId === null) {
      return;
    }
    onConfirm(targetId);
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) {
          onCancel();
        }
      }}
      labelledBy={titleId}
      className="w-[460px]"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-lg p-lg">
        <div className="flex items-start gap-md">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high text-primary">
            <span className="material-symbols-outlined" aria-hidden="true">
              drive_file_move
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-headline-md font-headline text-on-surface">
              Move note
            </h2>
            <p className="mt-xs text-body-md text-on-surface-variant">
              Choose a project for &ldquo;{noteTitle}&rdquo;. Its todos, snippets, attachments, and
              commands move with it.
            </p>
          </div>
        </div>

        {destinations.length === 0 ? (
          <p className="rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-md text-body-sm text-on-surface-variant">
            There are no other projects yet. Create another project in the sidebar, then move this
            note.
          </p>
        ) : (
          <fieldset className="flex max-h-[260px] min-h-0 flex-col gap-xs overflow-y-auto">
            <legend className="mb-xs text-label-md text-on-surface-variant">
              Destination project
            </legend>
            {destinations.map((project) => {
              const checked = targetId === project.id;
              return (
                <label
                  key={project.id}
                  className={`flex cursor-pointer items-center gap-sm rounded-md border px-md py-sm transition-colors duration-100 ease-out ${
                    checked
                      ? "border-primary bg-surface-container-high"
                      : "border-outline-variant bg-surface-container-low hover:border-outline"
                  }`}
                >
                  <input
                    type="radio"
                    name={groupName}
                    value={project.id}
                    checked={checked}
                    onChange={() => setTargetId(project.id)}
                    disabled={busy}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                  />
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full ${DOT_BG[project.color]}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-body-md text-on-surface">
                    {project.name}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}

        {error ? (
          <p role="alert" className="text-body-sm text-error">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-sm">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
            <Kbd>Esc</Kbd>
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || targetId === null}>
            {busy ? "Moving…" : "Move note"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
