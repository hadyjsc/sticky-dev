import { useId } from "react";

import { SHORTCUT_GROUPS } from "../lib/shortcuts";
import { Kbd } from "./Kbd";
import { Modal } from "./Modal";

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const titleId = useId();

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      closeOnBackdrop
      className="w-[520px] max-w-[calc(100vw-32px)]"
    >
      <div className="flex max-h-[calc(100vh-48px)] flex-col">
        <div className="flex items-center justify-between gap-sm border-b border-outline-variant px-md py-sm">
          <div className="flex min-w-0 items-center gap-sm">
            <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
              keyboard
            </span>
            <h2 id={titleId} className="text-title-md font-headline text-on-surface">
              Keyboard shortcuts
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-md py-sm">
          {SHORTCUT_GROUPS.map((group, index) => (
            <section
              key={group.title}
              aria-labelledby={`${titleId}-group-${index}`}
              className={index > 0 ? "mt-md" : ""}
            >
              <h3
                id={`${titleId}-group-${index}`}
                className="mb-xs text-label-sm tracking-[0.08em] text-on-surface-variant uppercase"
              >
                {group.title}
              </h3>
              <dl className="flex flex-col">
                {group.entries.map((entry) => (
                  <div
                    key={`${group.title}-${entry.label}`}
                    className="flex items-center justify-between gap-md border-b border-outline-variant py-xs last:border-b-0"
                  >
                    <dt className="min-w-0 text-body-sm text-on-surface">{entry.label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {entry.keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <div className="flex items-center justify-between gap-sm border-t border-outline-variant px-md py-sm text-body-sm text-on-surface-variant">
          <span className="flex items-center gap-xs">
            <Kbd>Esc</Kbd>
            <span>Close</span>
          </span>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
