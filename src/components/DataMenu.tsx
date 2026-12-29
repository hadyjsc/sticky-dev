import { open, save } from "@tauri-apps/plugin-dialog";
import { useEffect, useId, useRef, useState } from "react";

import * as api from "../lib/api";
import { errorMessage } from "../lib/errors";
import { formatDateTime } from "../lib/format";
import { handleMenuKeyDown } from "../lib/menuKeyboard";
import { showNotice } from "../lib/notice";
import { formatCount } from "../lib/text";
import { useTerminal } from "../state/terminal";
import { useWorkspace } from "../state/workspace";
import type { BackupSummary } from "../types";
import { ArchivedNotesDialog } from "./ArchivedNotesDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { PassphraseDialog } from "./PassphraseDialog";
import { TrashDialog } from "./TrashDialog";

type BusyKind = "import" | "folder";

interface ImportTarget {
  path: string;
  name: string;
  summary: BackupSummary;
  passphrase?: string;
}

const BACKUP_FILTERS = [
  { name: "StickyDev backup", extensions: ["stn", "sdev", "json"] },
  { name: "Encrypted StickyDev backup", extensions: ["stn"] },
];

const MENU_ITEM_CLASS =
  "flex w-full items-center gap-sm rounded-sm px-sm py-xs text-left text-label-md text-on-surface transition-colors duration-100 ease-out hover:bg-surface-container-highest disabled:cursor-not-allowed disabled:opacity-50";

function fileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function backupCounts(summary: BackupSummary): string {
  return [
    formatCount(summary.projects, "project"),
    formatCount(summary.notes, "note"),
    formatCount(summary.attachmentFiles, "stored file"),
    formatCount(summary.commands, "command"),
    formatCount(summary.commandGroups, "command group"),
    formatCount(summary.commandRuns, "run"),
  ].join(", ");
}

function todayStamp(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function DataMenu() {
  const { flushAllPending, cancelPendingWrites, refresh } = useWorkspace();
  const { closeAllTabs } = useTerminal();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState<BusyKind | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [importTarget, setImportTarget] = useState<ImportTarget | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [exportEncryptedOpen, setExportEncryptedOpen] = useState(false);
  const [exportingEncrypted, setExportingEncrypted] = useState(false);
  const [exportEncryptedError, setExportEncryptedError] = useState<string | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<{ path: string; name: string } | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-data-menu]")) {
        return;
      }
      setMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  async function handlePickImport() {
    setMenuOpen(false);
    if (busy !== null) {
      return;
    }
    setBusy("import");
    try {
      const selected = await open({
        title: "Choose a StickyDev backup",
        multiple: false,
        directory: false,
        filters: BACKUP_FILTERS,
      });
      if (typeof selected !== "string" || selected.length === 0) {
        return;
      }
      if (await api.backupIsEncrypted(selected)) {
        setUnlockError(null);
        setUnlockTarget({ path: selected, name: fileName(selected) });
        return;
      }
      const summary = await api.inspectBackup(selected);
      setImportError(null);
      setImportTarget({ path: selected, name: fileName(selected), summary });
    } catch (error) {
      showNotice(errorMessage(error), 5200);
    } finally {
      setBusy(null);
    }
  }

  async function handleUnlockBackup(passphrase: string) {
    if (!unlockTarget || unlocking) {
      return;
    }
    setUnlocking(true);
    setUnlockError(null);
    try {
      const summary = await api.inspectBackup(unlockTarget.path, passphrase);
      setImportError(null);
      setImportTarget({ ...unlockTarget, summary, passphrase });
      setUnlockTarget(null);
    } catch (error) {
      setUnlockError(errorMessage(error));
    } finally {
      setUnlocking(false);
    }
  }

  async function handleExportEncrypted(passphrase: string) {
    if (exportingEncrypted) {
      return;
    }
    setExportingEncrypted(true);
    setExportEncryptedError(null);
    try {
      const target = await save({
        title: "Export encrypted StickyDev backup",
        defaultPath: `stickydev-backup-${todayStamp()}.stn`,
        filters: [{ name: "Encrypted StickyDev backup", extensions: ["stn"] }],
      });
      if (typeof target !== "string" || target.length === 0) {
        return;
      }
      const saved = await flushAllPending();
      if (!saved) {
        setExportEncryptedError(
          "Some edits could not be saved. Resolve the error, then export again.",
        );
        return;
      }
      const summary = await api.exportBackup(target, passphrase);
      setExportEncryptedOpen(false);
      showNotice(`Encrypted backup saved to ${fileName(target)}: ${backupCounts(summary)}.`, 5200);
    } catch (error) {
      setExportEncryptedError(errorMessage(error));
    } finally {
      setExportingEncrypted(false);
    }
  }

  async function confirmImport() {
    if (!importTarget || importing) {
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      await flushAllPending();
      cancelPendingWrites();
      const summary = await api.importBackup(importTarget.path, importTarget.passphrase);
      await refresh();
      closeAllTabs();
      setImportTarget(null);
      showNotice(`Backup imported: ${backupCounts(summary)}.`, 5200);
    } catch (error) {
      setImportError(errorMessage(error));
    } finally {
      setImporting(false);
    }
  }

  async function handleOpenDataFolder() {
    setMenuOpen(false);
    if (busy !== null) {
      return;
    }
    setBusy("folder");
    try {
      await api.openDataFolder();
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setBusy(null);
    }
  }

  const busyLabel = busy === "import" ? "Importing…" : "Data";
  const summary = importTarget?.summary ?? null;

  return (
    <div className="relative" data-data-menu>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setMenuOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        aria-busy={busy !== null || undefined}
        disabled={busy !== null}
        className="flex items-center gap-xs rounded-[6px] px-sm py-xs text-label-md text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span
          className={`material-symbols-outlined text-[18px] ${busy !== null ? "animate-spin" : ""}`}
          aria-hidden="true"
        >
          {busy !== null ? "progress_activity" : "database"}
        </span>
        <span>{busyLabel}</span>
      </button>

      {menuOpen ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Data and backups"
          onKeyDown={(event) =>
            handleMenuKeyDown(event, (restoreFocus) => {
              setMenuOpen(false);
              if (restoreFocus) {
                triggerRef.current?.focus();
              }
            })
          }
          className="absolute top-full right-0 z-30 mt-1 flex w-52 flex-col rounded-md border border-outline-variant bg-surface-container-high p-xs shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setArchivedOpen(true);
            }}
            className={MENU_ITEM_CLASS}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              archive
            </span>
            Archived notes
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setTrashOpen(true);
            }}
            className={MENU_ITEM_CLASS}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              restore_from_trash
            </span>
            Recently deleted
          </button>
          <div className="my-xs h-px bg-outline-variant" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setExportEncryptedError(null);
              setExportEncryptedOpen(true);
            }}
            className={MENU_ITEM_CLASS}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              lock
            </span>
            Export encrypted backup…
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void handlePickImport()}
            className={MENU_ITEM_CLASS}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              upload_file
            </span>
            Import backup…
          </button>
          <div className="my-xs h-px bg-outline-variant" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleOpenDataFolder()}
            className={MENU_ITEM_CLASS}
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              folder_open
            </span>
            Open data folder
          </button>
        </div>
      ) : null}

      <ArchivedNotesDialog
        open={archivedOpen}
        onClose={() => {
          setArchivedOpen(false);
          triggerRef.current?.focus();
        }}
      />

      <TrashDialog
        open={trashOpen}
        onClose={() => {
          setTrashOpen(false);
          triggerRef.current?.focus();
        }}
      />

      <PassphraseDialog
        open={exportEncryptedOpen}
        mode="encrypt"
        busy={exportingEncrypted}
        error={exportEncryptedError}
        onSubmit={(passphrase) => void handleExportEncrypted(passphrase)}
        onCancel={() => {
          if (exportingEncrypted) {
            return;
          }
          setExportEncryptedOpen(false);
          setExportEncryptedError(null);
        }}
        onClosed={() => triggerRef.current?.focus()}
      />

      <PassphraseDialog
        open={unlockTarget !== null}
        mode="decrypt"
        fileName={unlockTarget?.name ?? ""}
        busy={unlocking}
        error={unlockError}
        onSubmit={(passphrase) => void handleUnlockBackup(passphrase)}
        onCancel={() => {
          if (unlocking) {
            return;
          }
          setUnlockTarget(null);
          setUnlockError(null);
        }}
        onClosed={() => triggerRef.current?.focus()}
      />

      <ConfirmDialog
        open={importTarget !== null}
        title="Replace workspace with this backup?"
        description={
          importTarget
            ? `Importing "${importTarget.name}" replaces all projects, notes, todos, code snippets, attachments, and commands in this profile, including items in Recently deleted. A copy of your current database is saved to the backups folder first.`
            : ""
        }
        confirmLabel="Import and replace"
        icon="upload_file"
        tone="danger"
        busy={importing}
        error={importError}
        onCancel={() => {
          if (importing) {
            return;
          }
          setImportTarget(null);
          setImportError(null);
        }}
        onConfirm={() => {
          void confirmImport();
        }}
      >
        {importTarget && summary ? (
          <div className="rounded-md border border-outline-variant bg-surface-container-low p-md">
            <p className="flex items-center gap-xs text-label-md text-on-surface">
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                description
              </span>
              <span className="truncate">{importTarget.name}</span>
            </p>
            <p className="mt-xs text-body-sm text-on-surface-variant">
              Exported {formatDateTime(summary.exportedAt)} from StickyDev {summary.appVersion},
              schema version {summary.schemaVersion}
            </p>
            <dl className="mt-sm grid grid-cols-3 gap-x-md gap-y-xs text-body-sm">
              <div>
                <dt className="text-on-surface-variant">Projects</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.projects}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Notes</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.notes}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Todos</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.todos}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Code snippets</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.codeBlocks}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Attachments</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.attachments}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Stored files</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.attachmentFiles}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Commands</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.commands}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Command groups</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.commandGroups}
                </dd>
              </div>
              <div>
                <dt className="text-on-surface-variant">Run history</dt>
                <dd className="font-mono text-mono-sm text-on-surface tabular-nums">
                  {summary.commandRuns}
                </dd>
              </div>
            </dl>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
