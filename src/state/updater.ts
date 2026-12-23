import { Channel } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  checkForUpdate,
  dismissUpdate,
  downloadUpdate,
  getUpdateStatus,
  installUpdate,
} from "../lib/api";
import { errorMessage } from "../lib/errors";
import type { UpdateDownloadEvent, UpdateInfo, UpdateStatus } from "../types";

export type UpdateErrorPhase = "check" | "download" | "install";

export type UpdateFlowState =
  | { kind: "closed" }
  | { kind: "checking" }
  | { kind: "up-to-date"; currentVersion: string }
  | { kind: "available"; info: UpdateInfo }
  | {
      kind: "downloading";
      info: UpdateInfo;
      downloaded: number;
      total: number | null;
      verifying: boolean;
    }
  | { kind: "ready"; info: UpdateInfo; sizeBytes: number }
  | { kind: "installing"; info: UpdateInfo; sizeBytes: number }
  | {
      kind: "error";
      phase: UpdateErrorPhase;
      message: string;
      info: UpdateInfo | null;
      sizeBytes: number | null;
    };

type UpdateOperation = "check" | "download" | "install" | "dismiss" | null;

export function useUpdater(autoCheck: boolean) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [flow, setFlow] = useState<UpdateFlowState>({ kind: "closed" });
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const statusRef = useRef(status);
  statusRef.current = status;
  const operationRef = useRef<UpdateOperation>(null);
  const autoCheckedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getUpdateStatus()
      .then((next) => {
        if (!cancelled) {
          setStatus(next);
        }
      })
      .catch(() => {
        // Settings shows that the version is unavailable when the status read fails.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runCheck = useCallback(async (interactive: boolean) => {
    if (operationRef.current !== null) {
      return;
    }
    operationRef.current = "check";
    setChecking(true);
    if (interactive) {
      setFlow({ kind: "checking" });
    }
    try {
      const info = await checkForUpdate();
      if (!mountedRef.current) {
        return;
      }
      if (info) {
        setFlow({ kind: "available", info });
      } else if (interactive) {
        setFlow({
          kind: "up-to-date",
          currentVersion: statusRef.current?.currentVersion ?? "",
        });
      }
    } catch (error) {
      if (mountedRef.current && interactive) {
        setFlow({
          kind: "error",
          phase: "check",
          message: errorMessage(error),
          info: null,
          sizeBytes: null,
        });
      }
    } finally {
      operationRef.current = null;
      if (mountedRef.current) {
        setChecking(false);
      }
    }
  }, []);

  const runDownload = useCallback(async () => {
    if (operationRef.current !== null) {
      return;
    }
    const current = flowRef.current;
    let info: UpdateInfo;
    if (current.kind === "available") {
      info = current.info;
    } else if (current.kind === "error" && current.phase === "download" && current.info) {
      info = current.info;
    } else {
      return;
    }
    operationRef.current = "download";
    setFlow({
      kind: "downloading",
      info,
      downloaded: 0,
      total: null,
      verifying: false,
    });
    const channel = new Channel<UpdateDownloadEvent>();
    channel.onmessage = (event) => {
      if (!mountedRef.current) {
        return;
      }
      setFlow((previous) => {
        if (previous.kind !== "downloading") {
          return previous;
        }
        if (event.event === "progress") {
          return {
            ...previous,
            downloaded: event.data.downloaded,
            total: event.data.total,
          };
        }
        if (event.event === "verifying") {
          return { ...previous, verifying: true };
        }
        return previous;
      });
    };
    try {
      const result = await downloadUpdate(channel);
      if (!mountedRef.current) {
        return;
      }
      setFlow({
        kind: "ready",
        info: { ...info, version: result.version },
        sizeBytes: result.sizeBytes,
      });
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setFlow({
        kind: "error",
        phase: "download",
        message: errorMessage(error),
        info,
        sizeBytes: null,
      });
    } finally {
      operationRef.current = null;
    }
  }, []);

  const runInstall = useCallback(async () => {
    if (operationRef.current !== null) {
      return;
    }
    const current = flowRef.current;
    let info: UpdateInfo;
    let sizeBytes: number;
    if (current.kind === "ready") {
      info = current.info;
      sizeBytes = current.sizeBytes;
    } else if (current.kind === "error" && current.phase === "install" && current.info) {
      info = current.info;
      sizeBytes = current.sizeBytes ?? 0;
    } else {
      return;
    }
    operationRef.current = "install";
    setFlow({ kind: "installing", info, sizeBytes });
    try {
      await installUpdate();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setFlow({
        kind: "error",
        phase: "install",
        message: errorMessage(error),
        info,
        sizeBytes,
      });
    } finally {
      operationRef.current = null;
    }
  }, []);

  const runDismiss = useCallback(async () => {
    if (operationRef.current !== null) {
      return;
    }
    const current = flowRef.current;
    if (
      current.kind === "closed" ||
      current.kind === "checking" ||
      current.kind === "downloading" ||
      current.kind === "installing"
    ) {
      return;
    }
    operationRef.current = "dismiss";
    try {
      await dismissUpdate();
    } catch {
      // A later check resets the backend update state.
    } finally {
      operationRef.current = null;
      if (mountedRef.current) {
        setFlow({ kind: "closed" });
      }
    }
  }, []);

  useEffect(() => {
    if (!autoCheck || !status?.configured || autoCheckedRef.current) {
      return;
    }
    autoCheckedRef.current = true;
    void runCheck(false);
  }, [autoCheck, status, runCheck]);

  const checkForUpdates = useCallback(() => {
    void runCheck(true);
  }, [runCheck]);

  const download = useCallback(() => {
    void runDownload();
  }, [runDownload]);

  const install = useCallback(() => {
    void runInstall();
  }, [runInstall]);

  const retry = useCallback(() => {
    const current = flowRef.current;
    if (current.kind !== "error") {
      return;
    }
    if (current.phase === "check") {
      void runCheck(true);
    } else if (current.phase === "download") {
      void runDownload();
    } else {
      void runInstall();
    }
  }, [runCheck, runDownload, runInstall]);

  const dismiss = useCallback(() => {
    void runDismiss();
  }, [runDismiss]);

  return { status, checking, flow, checkForUpdates, download, install, retry, dismiss };
}
