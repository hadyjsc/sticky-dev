import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

const MIN_PASSPHRASE_CHARS = 8;

interface PassphraseDialogProps {
  open: boolean;
  mode: "encrypt" | "decrypt";
  fileName?: string;
  busy?: boolean;
  error?: string | null;
  onSubmit: (passphrase: string) => void;
  onCancel: () => void;
  onClosed?: () => void;
}

export function PassphraseDialog({
  open,
  mode,
  fileName = "",
  busy = false,
  error = null,
  onSubmit,
  onCancel,
  onClosed,
}: PassphraseDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const encrypting = mode === "encrypt";

  useEffect(() => {
    if (open) {
      setPassphrase("");
      setConfirmation("");
      setLocalError(null);
      const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => window.cancelAnimationFrame(frame);
    }
    return undefined;
  }, [open]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (encrypting && passphrase.length < MIN_PASSPHRASE_CHARS) {
      setLocalError(`Use a passphrase with at least ${MIN_PASSPHRASE_CHARS} characters.`);
      inputRef.current?.focus();
      return;
    }
    if (encrypting && passphrase !== confirmation) {
      setLocalError("The passphrases do not match.");
      return;
    }
    if (!encrypting && passphrase.length === 0) {
      setLocalError("Enter the passphrase for this backup.");
      inputRef.current?.focus();
      return;
    }
    setLocalError(null);
    onSubmit(passphrase);
  }

  const shownError = localError ?? error;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) {
          onCancel();
        }
      }}
      onClosed={onClosed}
      labelledBy={titleId}
      describedBy={descriptionId}
      className="w-[460px] max-w-[calc(100vw-32px)]"
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-md p-lg">
        <div className="flex items-start gap-md">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-container-high text-primary">
            <span className="material-symbols-outlined" aria-hidden="true">
              {encrypting ? "lock" : "lock_open"}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-headline-md font-headline text-on-surface">
              {encrypting ? "Encrypt backup with a passphrase" : "Enter backup passphrase"}
            </h2>
            <p id={descriptionId} className="mt-xs text-body-md text-on-surface-variant">
              {encrypting
                ? "StickyDev writes the backup as a .stn file encrypted with Argon2id and ChaCha20-Poly1305. You will need this passphrase to restore it, and it cannot be recovered."
                : `"${fileName}" is encrypted. Enter its passphrase to unlock the backup summary.`}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-xs">
          <label htmlFor={`${titleId}-passphrase`} className="text-label-md text-on-surface">
            Passphrase
          </label>
          <input
            id={`${titleId}-passphrase`}
            ref={inputRef}
            type="password"
            className="field"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            autoComplete={encrypting ? "new-password" : "current-password"}
            disabled={busy}
          />
          {encrypting ? (
            <p className="text-body-sm text-on-surface-variant">At least 8 characters.</p>
          ) : null}
        </div>

        {encrypting ? (
          <div className="flex flex-col gap-xs">
            <label htmlFor={`${titleId}-confirm`} className="text-label-md text-on-surface">
              Confirm passphrase
            </label>
            <input
              id={`${titleId}-confirm`}
              type="password"
              className="field"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="new-password"
              disabled={busy}
            />
          </div>
        ) : null}

        {shownError ? (
          <p role="alert" className="text-body-sm text-error">
            {shownError}
          </p>
        ) : null}

        <div className="flex justify-end gap-sm">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
            <Kbd>Esc</Kbd>
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Working…" : encrypting ? "Choose save location" : "Unlock backup"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
