import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";

import * as api from "../lib/api";
import { commandSnippet } from "../lib/commands";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { useTerminal } from "../state/terminal";
import { useWorkspace } from "../state/workspace";
import type { Command } from "../types";
import { RunCommandDialog } from "./RunCommandDialog";

const STICKY_RUN_EVENT = "sticky-run-command";

export function CommandRunBridge() {
  const { status, notes, commands, updateNote } = useWorkspace();
  const { runCommandInTab } = useTerminal();
  const [queue, setQueue] = useState<number[]>([]);
  const [dialogCommandId, setDialogCommandId] = useState<number | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [trustChecked, setTrustChecked] = useState(false);
  const runningRef = useRef(false);

  const dialogCommand =
    dialogCommandId === null
      ? null
      : (commands.find((command) => command.id === dialogCommandId) ?? null);
  const dialogNote = dialogCommand
    ? (notes.find((note) => note.id === dialogCommand.noteId) ?? null)
    : null;

  const refreshQueue = useCallback(async () => {
    try {
      const ids = await api.takePendingCommandRuns();
      if (ids.length > 0) {
        setQueue((current) => [...current, ...ids]);
      }
    } catch {
      // Pending runs only arrive from the desktop shell.
    }
  }, []);

  useEffect(() => {
    if (status !== "ready") {
      return;
    }
    let disposed = false;
    let unlisten: UnlistenFn | null = null;

    void refreshQueue();
    void listen(STICKY_RUN_EVENT, () => {
      if (!disposed) {
        void refreshQueue();
      }
    })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {
        // The event bridge is unavailable outside the desktop shell.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [status, refreshQueue]);

  useEffect(() => {
    if (dialogCommandId === null || (dialogCommand && dialogNote)) {
      return;
    }
    setDialogCommandId(null);
    setDialogBusy(false);
    setDialogError(null);
    setTrustChecked(false);
    showNotice(
      dialogCommand ? "That note is no longer available." : "That command is no longer available.",
      4200,
    );
  }, [dialogCommandId, dialogCommand, dialogNote]);

  const runCommand = useCallback(
    async (command: Command) => {
      if (command.kind === "app") {
        await api.runAppCommand(command.id);
        showNotice(`Launched ${commandSnippet(command)}.`);
        return;
      }
      await runCommandInTab(command);
    },
    [runCommandInTab],
  );

  useEffect(() => {
    if (
      status !== "ready" ||
      dialogCommandId !== null ||
      runningRef.current ||
      queue.length === 0
    ) {
      return;
    }
    const commandId = queue[0];
    const command = commands.find((item) => item.id === commandId);
    const note = command ? notes.find((item) => item.id === command.noteId) : null;
    if (!command || !note) {
      setQueue((current) => current.slice(1));
      showNotice("That command is no longer available.", 4200);
      return;
    }
    if (!note.trustedForCommands) {
      setDialogCommandId(commandId);
      setDialogError(null);
      setTrustChecked(false);
      setQueue((current) => current.slice(1));
      return;
    }
    runningRef.current = true;
    void runCommand(command)
      .catch((error: unknown) => showNotice(errorMessage(error), 4200))
      .finally(() => {
        runningRef.current = false;
        setQueue((current) => current.slice(1));
      });
  }, [status, queue, dialogCommandId, commands, notes, runCommand]);

  async function confirmDialogRun() {
    if (!dialogCommand || !dialogNote || dialogBusy) {
      return;
    }
    const command = dialogCommand;
    const note = dialogNote;
    const trustAfter = trustChecked;
    setDialogBusy(true);
    setDialogError(null);
    try {
      await runCommand(command);
      if (trustAfter && !note.trustedForCommands) {
        updateNote(note.id, { trustedForCommands: true }, true);
        showNotice("Note trusted for commands. Run skips the dialog from now on.");
      }
      setDialogCommandId(null);
      setTrustChecked(false);
    } catch (error) {
      setDialogError(errorMessage(error));
    } finally {
      setDialogBusy(false);
    }
  }

  function cancelDialogRun() {
    if (dialogBusy) {
      return;
    }
    setDialogCommandId(null);
    setDialogError(null);
    setTrustChecked(false);
  }

  if (!dialogCommand || !dialogNote) {
    return null;
  }

  return (
    <RunCommandDialog
      command={dialogCommand}
      mode={dialogCommand.kind === "app" ? "app" : "tab"}
      note={dialogNote}
      busy={dialogBusy}
      error={dialogError}
      trustChecked={trustChecked}
      onTrustChange={setTrustChecked}
      onCancel={cancelDialogRun}
      onConfirm={() => void confirmDialogRun()}
    />
  );
}
