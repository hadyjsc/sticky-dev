import { useId, type ReactNode } from "react";

import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  icon?: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  icon,
  tone = "primary",
  busy = false,
  error = null,
  onCancel,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const titleId = useId();
  const resolvedIcon = icon ?? (tone === "danger" ? "delete" : "info");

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
      <div className="flex flex-col gap-lg p-lg">
        <div className="flex items-start gap-md">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high text-primary">
            <span className="material-symbols-outlined" aria-hidden="true">
              {resolvedIcon}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-headline-md font-headline text-on-surface">
              {title}
            </h2>
            <p className="mt-xs text-body-md text-on-surface-variant">{description}</p>
          </div>
        </div>
        {children}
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
          <button
            type="button"
            className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
