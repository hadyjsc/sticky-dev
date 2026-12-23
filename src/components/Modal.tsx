import { useEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  onClosed?: () => void;
  labelledBy?: string;
  describedBy?: string;
  ariaLabel?: string;
  role?: "dialog" | "alertdialog";
  className?: string;
  closeOnBackdrop?: boolean;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  onClosed,
  labelledBy,
  describedBy,
  ariaLabel,
  role = "dialog",
  className = "",
  closeOnBackdrop = false,
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
      onClosed?.();
    }
  }, [open, onClosed]);

  return (
    <dialog
      ref={dialogRef}
      className={`modal ${className}`}
      role={role}
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-label={ariaLabel}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        const dialog = dialogRef.current;
        if (open && dialog && !dialog.open) {
          onClose();
        }
      }}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      {open ? children : null}
    </dialog>
  );
}
