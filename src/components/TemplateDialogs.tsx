import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { noteContentText } from "../lib/noteContent";
import { formatCount, titleOrFallback } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import type { Note, NoteTemplate, TemplateCodeBlock, TemplateTodo } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

const NAME_MAX_CHARS = 80;

interface SaveTemplateDialogProps {
  open: boolean;
  onClose: () => void;
  defaultName: string;
  title: string;
  bodyHtml: string;
  todos: TemplateTodo[];
  codeBlocks: TemplateCodeBlock[];
}

export function SaveTemplateDialog({
  open,
  onClose,
  defaultName,
  title,
  bodyHtml,
  todos,
  codeBlocks,
}: SaveTemplateDialogProps) {
  const { createTemplate } = useWorkspace();
  const titleId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(defaultName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setError(null);
      setSaving(false);
    }
  }, [open, defaultName]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a template name.");
      nameRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await createTemplate(trimmed, title, bodyHtml, todos, codeBlocks);
      showNotice(`Template "${created.name}" saved.`);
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
      className="w-[460px] max-w-[calc(100vw-32px)]"
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col">
        <div className="flex items-center justify-between gap-sm border-b border-outline-variant px-md py-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              bookmark_add
            </span>
            <h2 id={titleId} className="truncate text-title-md font-headline text-on-surface">
              Save as template
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn shrink-0"
            onClick={onClose}
            disabled={saving}
            aria-label="Close save as template"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <div className="flex flex-col gap-sm px-md py-md">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${titleId}-name`} className="text-label-md text-on-surface">
              Template name
            </label>
            <input
              id={`${titleId}-name`}
              ref={nameRef}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={saving}
              maxLength={NAME_MAX_CHARS}
              autoComplete="off"
              autoFocus
              className="field"
            />
          </div>
          <p className="text-body-sm text-on-surface-variant">
            Snapshots the note title &ldquo;{titleOrFallback(title)}&rdquo;, the note content,{" "}
            {formatCount(todos.length, "todo")}, and{" "}
            {formatCount(codeBlocks.length, "code snippet")}. Attachments and commands are not
            included.
          </p>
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
            {saving ? "Saving…" : "Save template"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface TemplatePickerDialogProps {
  open: boolean;
  onClose: () => void;
  project: { id: number; name: string } | null;
  onCreated: (note: Note) => void;
}

export function TemplatePickerDialog({
  open,
  onClose,
  project,
  onCreated,
}: TemplatePickerDialogProps) {
  const { templates, createNoteFromTemplate, deleteTemplate } = useWorkspace();
  const titleId = useId();
  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NoteTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setApplyingId(null);
      setError(null);
      setDeleteTarget(null);
      setDeleteError(null);
    }
  }, [open]);

  async function applyTemplate(template: NoteTemplate) {
    if (!project || applyingId !== null) {
      return;
    }
    setApplyingId(template.id);
    setError(null);
    try {
      const created = await createNoteFromTemplate(project.id, template.id);
      showNotice(`Note created from "${template.name}".`);
      onClose();
      onCreated(created);
    } catch (applyError) {
      setError(errorMessage(applyError));
    } finally {
      setApplyingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteTemplate(deleteTarget.id);
      showNotice(`Template "${deleteTarget.name}" deleted.`);
      setDeleteTarget(null);
    } catch (removeError) {
      setDeleteError(errorMessage(removeError));
    } finally {
      setDeleting(false);
    }
  }

  const busy = applyingId !== null;

  return (
    <>
      <Modal
        open={open}
        onClose={() => {
          if (!busy) {
            onClose();
          }
        }}
        labelledBy={titleId}
        className="w-[560px] max-w-[calc(100vw-32px)]"
      >
        <div className="flex max-h-[min(620px,calc(100vh-64px))] flex-col">
          <header className="flex items-start gap-md border-b border-outline-variant p-lg">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high text-primary">
              <span className="material-symbols-outlined" aria-hidden="true">
                library_add
              </span>
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-headline-md font-headline text-on-surface">
                New note from template
              </h2>
              <p className="mt-xs text-body-sm text-on-surface-variant">
                {project
                  ? `Creates a note in ${project.name} with the template's title, note content, todos, and code snippets.`
                  : "Select a project first."}
              </p>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-sm overflow-y-auto p-lg">
            {error ? (
              <p
                role="alert"
                className="rounded-md border border-outline-variant bg-surface-container-low px-md py-sm text-body-sm text-error"
              >
                {error}
              </p>
            ) : null}
            {templates.length === 0 ? (
              <p className="px-md py-xl text-center text-body-sm text-on-surface-variant">
                No templates available yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-sm">
                {templates.map((template) => {
                  const applying = applyingId === template.id;
                  return (
                    <li
                      key={template.id}
                      className="flex flex-wrap items-center justify-between gap-x-md gap-y-sm rounded-md border border-outline-variant bg-surface-container-low px-md py-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="flex min-w-0 items-center gap-xs">
                          <span className="truncate text-title-sm text-on-surface">
                            {template.name}
                          </span>
                          {template.builtin ? (
                            <span className="shrink-0 rounded-sm bg-surface-container-high px-xs py-0.5 text-label-sm text-on-surface-variant">
                              Built-in
                            </span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 truncate text-body-sm text-on-surface-variant">
                          {template.title ? `Title "${template.title}" · ` : "Untitled · "}
                          {noteContentText(template.bodyHtml).length > 0 ? "Note content · " : ""}
                          {formatCount(template.todos.length, "todo")} ·{" "}
                          {formatCount(template.codeBlocks.length, "code snippet")}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-xs">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => void applyTemplate(template)}
                          disabled={busy || project === null}
                          aria-busy={applying || undefined}
                          aria-label={`Create note from template ${template.name}`}
                        >
                          {applying ? "Creating…" : "Use template"}
                        </button>
                        {template.builtin ? null : (
                          <button
                            type="button"
                            className="rounded-[6px] px-sm py-1 text-label-md text-error transition-colors duration-100 ease-out hover:bg-error-container hover:text-on-error-container disabled:cursor-not-allowed disabled:opacity-50"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(template);
                            }}
                            disabled={busy}
                            aria-label={`Delete template ${template.name}`}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <footer className="flex justify-end border-t border-outline-variant p-lg pt-md">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
              Close
              <Kbd>Esc</Kbd>
            </button>
          </footer>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this template?"
        description={
          deleteTarget
            ? `This removes "${deleteTarget.name}" from your templates. Notes already created from it are not affected.`
            : ""
        }
        confirmLabel="Delete template"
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
