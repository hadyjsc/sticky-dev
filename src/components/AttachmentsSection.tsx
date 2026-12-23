import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";

import { useAttachmentObjectUrl } from "../hooks/useAttachmentObjectUrl";
import { useRelinkAttachment } from "../hooks/useRelinkAttachment";
import { useReorder } from "../hooks/useReorder";
import * as api from "../lib/api";
import {
  ATTACHMENT_KIND_ICONS,
  attachmentIconClass,
  attachmentModeLabel,
  attachmentRevision,
} from "../lib/attachments";
import { errorMessage } from "../lib/errors";
import { formatBytes } from "../lib/format";
import { showNotice } from "../lib/notice";
import { formatCount } from "../lib/text";
import { useWorkspace } from "../state/workspace";
import type { Attachment, Note } from "../types";
import { AttachmentViewer } from "./AttachmentViewer";
import { ConfirmDialog } from "./ConfirmDialog";
import { StickyVisibilityToggle } from "./StickyVisibilityToggle";

interface AttachmentsSectionProps {
  note: Note;
}

const CARD_BUTTON_CLASS =
  "inline-flex h-6 items-center justify-center rounded-sm border border-outline-variant bg-surface-container-high text-on-surface transition-colors duration-100 ease-out hover:border-primary disabled:opacity-50 disabled:hover:border-outline-variant";

function AttachmentThumbnail({ attachment }: { attachment: Attachment }) {
  const { url, loading } = useAttachmentObjectUrl(
    attachment.id,
    attachment.mimeType,
    attachmentRevision(attachment),
  );

  return (
    <div className="flex h-20 w-full items-center justify-center overflow-hidden rounded-sm border border-outline-variant bg-surface-container-low">
      {url ? (
        <img src={url} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <span
          className={`material-symbols-outlined text-headline-lg ${
            loading ? "text-outline" : attachmentIconClass("image")
          }`}
          aria-hidden="true"
        >
          {ATTACHMENT_KIND_ICONS.image}
        </span>
      )}
    </div>
  );
}

export function AttachmentsSection({ note }: AttachmentsSectionProps) {
  const {
    attachments,
    addAttachmentCopy,
    addAttachmentLink,
    deleteAttachment,
    renameAttachment,
    updateAttachmentVisibility,
    reorderAttachments,
  } = useWorkspace();
  const items = attachments
    .filter((attachment) => attachment.noteId === note.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const reorder = useReorder({
    items,
    nameOf: (attachment) => attachment.originalName,
    noun: "attachment",
    apply: (ids) => reorderAttachments(note.id, ids),
  });
  const relinkState = useRelinkAttachment();

  const [busyMode, setBusyMode] = useState<"copy" | "link" | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [visibilityBusyId, setVisibilityBusyId] = useState<number | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Attachment | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<Attachment | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const viewing = viewingId === null ? null : (items.find((item) => item.id === viewingId) ?? null);

  function startRename(attachment: Attachment) {
    setRenameTarget(attachment);
    setRenameName(attachment.originalName);
    setRenameError(null);
  }

  async function confirmRename() {
    if (!renameTarget || renaming) {
      return;
    }
    const trimmed = renameName.trim();
    if (!trimmed) {
      setRenameError("Enter a file name.");
      return;
    }
    if (trimmed === renameTarget.originalName) {
      setRenameTarget(null);
      setRenameError(null);
      return;
    }
    setRenaming(true);
    setRenameError(null);
    try {
      const updated = await renameAttachment(renameTarget.id, trimmed);
      setRenameTarget(null);
      showNotice(`Renamed attachment to "${updated.originalName}".`);
    } catch (error) {
      setRenameError(errorMessage(error));
    } finally {
      setRenaming(false);
    }
  }

  async function pickAndAdd(mode: "copy" | "link") {
    if (busyMode !== null) {
      return;
    }
    setAddError(null);
    setBusyMode(mode);
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: mode === "copy" ? "Attach a file" : "Link a file",
      });
      if (typeof selected !== "string" || selected.length === 0) {
        return;
      }
      const created =
        mode === "copy"
          ? await addAttachmentCopy(note.id, selected)
          : await addAttachmentLink(note.id, selected);
      showNotice(
        mode === "copy"
          ? `Copied "${created.originalName}" into StickyDev.`
          : `Linked "${created.originalName}" by path.`,
      );
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setBusyMode(null);
    }
  }

  async function handleOpenDefault(attachment: Attachment) {
    if (openingId !== null) {
      return;
    }
    setOpeningId(attachment.id);
    try {
      await api.openAttachmentDefault(attachment.id);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setOpeningId(null);
    }
  }

  async function toggleVisibility(attachment: Attachment) {
    if (visibilityBusyId !== null) {
      return;
    }
    setVisibilityBusyId(attachment.id);
    try {
      await updateAttachmentVisibility(attachment.id, !attachment.showOnSticky);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setVisibilityBusyId(null);
    }
  }

  async function confirmRemove() {
    if (!removeTarget) {
      return;
    }
    setRemoving(true);
    setRemoveError(null);
    const targetId = removeTarget.id;
    try {
      await deleteAttachment(targetId);
      if (viewingId === targetId) {
        setViewingId(null);
      }
      setRemoveTarget(null);
      showNotice("Attachment removed.");
    } catch (error) {
      setRemoveError(errorMessage(error));
    } finally {
      setRemoving(false);
    }
  }

  const removeTargetName = removeTarget ? removeTarget.originalName : "";

  return (
    <section aria-labelledby="attachments-heading" className="flex flex-col gap-sm">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h3 id="attachments-heading" className="text-title-md font-headline text-on-surface">
          Attachments
        </h3>
        <div className="flex flex-wrap items-center gap-sm">
          <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {formatCount(items.length, "file")}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void pickAndAdd("copy")}
            disabled={busyMode !== null}
            title="Copy a file into StickyDev storage"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              attach_file
            </span>
            {busyMode === "copy" ? "Adding…" : "Attach file"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void pickAndAdd("link")}
            disabled={busyMode !== null}
            title="Reference a file at its current path"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              link
            </span>
            {busyMode === "link" ? "Adding…" : "Link file"}
          </button>
        </div>
      </div>

      {addError ? (
        <p role="alert" className="text-body-sm text-error">
          {addError}
        </p>
      ) : null}

      {relinkState.error && items.some((item) => item.id === relinkState.error?.id) ? (
        <p role="alert" className="text-body-sm text-error">
          Could not relink the file: {relinkState.error.message}
        </p>
      ) : null}

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-sm rounded-md border border-dashed border-outline-variant bg-surface-container-low px-md py-lg text-center">
          <span className="material-symbols-outlined text-[28px] text-outline" aria-hidden="true">
            attach_file
          </span>
          <h4 className="text-title-sm font-headline text-on-surface">No attachments yet</h4>
          <p className="max-w-[420px] text-body-sm text-on-surface-variant">
            Attach a file to copy it into StickyDev, or link a file that stays where it is on disk.
            Images, PDFs, Markdown, code, text, and CSV files can be previewed here.
          </p>
          <div className="mt-xs flex flex-wrap items-center justify-center gap-sm">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void pickAndAdd("copy")}
              disabled={busyMode !== null}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                attach_file
              </span>
              {busyMode === "copy" ? "Adding…" : "Attach first file"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void pickAndAdd("link")}
              disabled={busyMode !== null}
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                link
              </span>
              {busyMode === "link" ? "Adding…" : "Link a file"}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-sm sm:grid-cols-2 xl:grid-cols-3">
          {items.map((attachment) => (
            <article
              key={attachment.id}
              {...reorder.dropProps(attachment)}
              className={`flex min-w-0 flex-col justify-between gap-sm rounded-md border bg-surface-container p-sm transition-colors duration-100 ease-out ${
                reorder.isDropTarget(attachment)
                  ? "border-primary ring-2 ring-primary ring-offset-2 ring-offset-background"
                  : "border-outline-variant"
              } ${reorder.isDragging(attachment) ? "opacity-60" : ""}`}
              title={attachmentModeLabel(attachment.mode)}
            >
              <div className="flex min-w-0 flex-col gap-xs">
                {attachment.kind === "image" ? (
                  <AttachmentThumbnail attachment={attachment} />
                ) : (
                  <div className="flex h-20 w-full items-center justify-center rounded-sm border border-outline-variant bg-surface-container-low">
                    <span
                      className={`material-symbols-outlined text-headline-lg ${attachmentIconClass(attachment.kind)}`}
                      aria-hidden="true"
                    >
                      {ATTACHMENT_KIND_ICONS[attachment.kind]}
                    </span>
                  </div>
                )}
                <div className="flex min-w-0 items-center justify-between gap-xs">
                  <span
                    className="truncate text-title-sm text-on-surface"
                    title={attachment.originalName}
                  >
                    {attachment.originalName}
                  </span>
                  <span className="flex shrink-0 items-center gap-xs">
                    {attachment.mode === "link" ? (
                      <>
                        <span
                          className="material-symbols-outlined text-[14px] text-on-surface-variant"
                          aria-hidden="true"
                          title="Linked by path"
                        >
                          link
                        </span>
                        <span className="sr-only">Linked by path.</span>
                      </>
                    ) : null}
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                      {formatBytes(attachment.sizeBytes)}
                    </span>
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-xs">
                <button
                  {...reorder.dragHandleProps(attachment)}
                  className={`${CARD_BUTTON_CLASS} w-6 shrink-0 cursor-grab active:cursor-grabbing`}
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    drag_indicator
                  </span>
                </button>
                <StickyVisibilityToggle
                  visible={attachment.showOnSticky}
                  itemName={attachment.originalName}
                  onToggle={() => void toggleVisibility(attachment)}
                  disabled={visibilityBusyId === attachment.id}
                />
                <button
                  type="button"
                  className={`${CARD_BUTTON_CLASS} flex-1 px-xs text-label-sm`}
                  onClick={() => setViewingId(attachment.id)}
                  aria-label={`Preview ${attachment.originalName}`}
                >
                  Preview
                </button>
                {attachment.mode === "link" ? (
                  <button
                    type="button"
                    className={`${CARD_BUTTON_CLASS} w-6`}
                    onClick={() => {
                      relinkState.clearError();
                      relinkState.relink(attachment);
                    }}
                    disabled={relinkState.relinkingId !== null}
                    aria-label={`Relink ${attachment.originalName}`}
                    title="Relink moved file"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      folder_open
                    </span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`${CARD_BUTTON_CLASS} w-6`}
                  onClick={() => startRename(attachment)}
                  aria-label={`Rename ${attachment.originalName}`}
                  title="Rename attachment"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    edit
                  </span>
                </button>
                <button
                  type="button"
                  className={`${CARD_BUTTON_CLASS} w-6`}
                  onClick={() => void handleOpenDefault(attachment)}
                  disabled={openingId === attachment.id}
                  aria-label={`Open ${attachment.originalName} with default app`}
                  title="Open with default app"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    open_in_new
                  </span>
                </button>
                <button
                  type="button"
                  className={`${CARD_BUTTON_CLASS} w-6 hover:border-error hover:text-error`}
                  onClick={() => {
                    setRemoveError(null);
                    setRemoveTarget(attachment);
                  }}
                  aria-label={`Remove ${attachment.originalName}`}
                  title="Remove attachment"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    delete
                  </span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={renameTarget !== null}
        title="Rename attachment"
        description="Change how this file is listed in the note. The file on disk keeps its current name."
        confirmLabel="Save name"
        busy={renaming}
        error={renameError}
        onCancel={() => {
          if (renaming) {
            return;
          }
          setRenameTarget(null);
          setRenameError(null);
        }}
        onConfirm={() => {
          void confirmRename();
        }}
      >
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-on-surface-variant">File name</span>
          <input
            value={renameName}
            onChange={(event) => setRenameName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void confirmRename();
              }
            }}
            disabled={renaming}
            maxLength={255}
            autoComplete="off"
            autoFocus
            className="field"
          />
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove this attachment?"
        description={
          removeTarget?.mode === "copy"
            ? `This removes "${removeTargetName}" from this note and deletes the copy stored inside StickyDev. The original file is not affected. This cannot be undone.`
            : `This removes "${removeTargetName}" from this note. The linked file stays untouched at its current path.`
        }
        confirmLabel="Remove attachment"
        tone="danger"
        busy={removing}
        error={removeError}
        onCancel={() => {
          setRemoveTarget(null);
          setRemoveError(null);
        }}
        onConfirm={() => {
          void confirmRemove();
        }}
      />

      {viewing ? (
        <AttachmentViewer attachment={viewing} onClose={() => setViewingId(null)} />
      ) : null}
    </section>
  );
}
