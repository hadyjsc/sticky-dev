import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import * as api from "../lib/api";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import { firstLine } from "../lib/text";
import type { Command, ShellKind, TerminalExitEvent, TerminalOutputEvent } from "../types";
import { useWorkspace } from "./workspace";

const INITIAL_COLS = 80;
const INITIAL_ROWS = 24;

export type TerminalStatus = "starting" | "running" | "stopped" | "failed";

export interface TerminalTab {
  id: string;
  sessionId: string;
  commandId: number;
  noteId: number;
  label: string;
  cwd: string;
  shell: ShellKind;
  commandText: string;
  status: TerminalStatus;
  exitCode: number | null;
  error: string | null;
}

export interface TerminalSink {
  write: (data: Uint8Array | string) => void;
  reset: () => void;
  fit: () => void;
  size: () => { cols: number; rows: number };
  focus: () => void;
}

function commandLabel(commandText: string, maxLength = 32): string {
  const line = commandText.split(/\r?\n/).find((item) => item.trim().length > 0) ?? "";
  const trimmed = line.trim();
  return trimmed.length > 0 ? firstLine(trimmed, maxLength) : "command";
}

function commandTabLabel(command: Pick<Command, "title" | "commandText">): string {
  const title = command.title.trim();
  return title.length > 0 ? firstLine(title, 48) : commandLabel(command.commandText);
}

function decodeBase64(dataBase64: string): Uint8Array {
  const binary = window.atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

interface TerminalContextValue {
  tabs: TerminalTab[];
  activeTabId: string | null;
  activeTab: TerminalTab | null;
  collapsed: boolean;
  toggleCollapsed: () => void;
  setCollapsed: (value: boolean) => void;
  setActiveTab: (tabId: string) => void;
  focusTab: (tabId: string) => void;
  runCommandInTab: (command: Command) => Promise<void>;
  stopTab: (tabId: string) => Promise<void>;
  restartTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  closeAllTabs: () => void;
  registerSink: (tabId: string, sink: TerminalSink) => () => void;
}

const TerminalContext = createContext<TerminalContextValue | null>(null);

export function TerminalProvider({ children }: { children: ReactNode }) {
  const { commands } = useWorkspace();
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const tabsRef = useRef<TerminalTab[]>([]);
  const commandsRef = useRef<Command[]>(commands);
  commandsRef.current = commands;

  const sinksRef = useRef(new Map<string, TerminalSink>());
  const pendingOutputRef = useRef(new Map<string, Array<Uint8Array | string>>());
  const sequenceRef = useRef(0);

  const updateTabs = useCallback((updater: (previous: TerminalTab[]) => TerminalTab[]) => {
    const next = updater(tabsRef.current);
    tabsRef.current = next;
    setTabs(next);
  }, []);

  const pushToTab = useCallback((tabId: string, chunk: Uint8Array | string) => {
    const sink = sinksRef.current.get(tabId);
    if (sink) {
      sink.write(chunk);
      return;
    }
    const pending = pendingOutputRef.current.get(tabId);
    if (pending) {
      pending.push(chunk);
    } else {
      pendingOutputRef.current.set(tabId, [chunk]);
    }
  }, []);

  const handleOutput = useCallback(
    (payload: TerminalOutputEvent) => {
      const tab = tabsRef.current.find((item) => item.sessionId === payload.sessionId);
      if (!tab) {
        return;
      }
      pushToTab(tab.id, decodeBase64(payload.dataBase64));
    },
    [pushToTab],
  );

  const handleExit = useCallback(
    (payload: TerminalExitEvent) => {
      const tab = tabsRef.current.find((item) => item.sessionId === payload.sessionId);
      if (!tab) {
        return;
      }
      if (!payload.stopped && payload.exitCode !== null) {
        const color = payload.exitCode === 0 ? "2" : "31";
        pushToTab(
          tab.id,
          `\r\n\x1b[${color}m[process exited with code ${payload.exitCode}]\x1b[0m\r\n`,
        );
      }
      updateTabs((previous) =>
        previous.map((item) =>
          item.id === tab.id && item.sessionId === payload.sessionId
            ? {
                ...item,
                status: "stopped",
                exitCode: payload.stopped ? null : payload.exitCode,
                error: null,
              }
            : item,
        ),
      );
    },
    [pushToTab, updateTabs],
  );

  useEffect(() => {
    let disposed = false;
    let unlistenOutput: UnlistenFn | null = null;
    let unlistenExit: UnlistenFn | null = null;

    async function setup() {
      try {
        const [offOutput, offExit] = await Promise.all([
          listen<TerminalOutputEvent>("terminal-output", (event) => handleOutput(event.payload)),
          listen<TerminalExitEvent>("terminal-exit", (event) => handleExit(event.payload)),
        ]);
        if (disposed) {
          offOutput();
          offExit();
          return;
        }
        unlistenOutput = offOutput;
        unlistenExit = offExit;
      } catch (error) {
        if (!disposed) {
          showNotice(`Terminal events unavailable: ${errorMessage(error)}`, 4200);
        }
      }
    }

    void setup();
    // Tabs live in this provider only, so sessions from a previous page load can be stopped.
    void api.stopAllTerminals().catch(() => undefined);

    return () => {
      disposed = true;
      unlistenOutput?.();
      unlistenExit?.();
    };
  }, [handleExit, handleOutput]);

  useEffect(() => {
    const validCommandIds = new Set(
      commands.filter((command) => command.kind !== "app").map((command) => command.id),
    );
    if (tabsRef.current.every((tab) => validCommandIds.has(tab.commandId))) {
      return;
    }
    const remaining = tabsRef.current.filter((tab) => validCommandIds.has(tab.commandId));
    for (const tab of tabsRef.current) {
      if (!validCommandIds.has(tab.commandId)) {
        pendingOutputRef.current.delete(tab.id);
      }
    }
    const removedIds = new Set(
      tabsRef.current.filter((tab) => !validCommandIds.has(tab.commandId)).map((tab) => tab.id),
    );
    updateTabs(() => remaining);
    setActiveTabId((current) => {
      if (current !== null && !removedIds.has(current)) {
        return current;
      }
      return remaining[remaining.length - 1]?.id ?? null;
    });
  }, [commands, updateTabs]);

  const setActiveTab = useCallback((tabId: string) => {
    if (tabsRef.current.some((tab) => tab.id === tabId)) {
      setActiveTabId(tabId);
    }
  }, []);

  const focusTab = useCallback((tabId: string) => {
    sinksRef.current.get(tabId)?.focus();
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => !value);
  }, []);

  const registerSink = useCallback((tabId: string, sink: TerminalSink) => {
    sinksRef.current.set(tabId, sink);
    const pending = pendingOutputRef.current.get(tabId);
    if (pending && pending.length > 0) {
      pendingOutputRef.current.delete(tabId);
      for (const chunk of pending) {
        sink.write(chunk);
      }
    }
    return () => {
      if (sinksRef.current.get(tabId) === sink) {
        sinksRef.current.delete(tabId);
      }
    };
  }, []);

  const nextSessionStamp = useCallback(() => {
    sequenceRef.current += 1;
    return `${Date.now().toString(36)}-${sequenceRef.current}`;
  }, []);

  const runCommandInTab = useCallback(
    async (command: Command) => {
      if (command.kind === "app") {
        throw new Error("Application commands cannot run in a terminal tab.");
      }
      const stamp = nextSessionStamp();
      const tabId = `tab-${stamp}`;
      const sessionId = `sess-${stamp}`;
      const tab: TerminalTab = {
        id: tabId,
        sessionId,
        commandId: command.id,
        noteId: command.noteId,
        label: commandTabLabel(command),
        cwd: command.cwd,
        shell: command.shell as ShellKind,
        commandText: command.commandText,
        status: "starting",
        exitCode: null,
        error: null,
      };
      updateTabs((previous) => [...previous, tab]);
      setActiveTabId(tabId);
      setCollapsed(false);
      try {
        await api.startTerminal(sessionId, command.id, INITIAL_COLS, INITIAL_ROWS);
        if (!tabsRef.current.some((item) => item.id === tabId && item.sessionId === sessionId)) {
          await api.stopTerminal(sessionId).catch(() => undefined);
          return;
        }
        updateTabs((previous) =>
          previous.map((item) =>
            item.id === tabId && item.sessionId === sessionId && item.status === "starting"
              ? { ...item, status: "running" }
              : item,
          ),
        );
      } catch (error) {
        const remaining = tabsRef.current.filter((item) => item.id !== tabId);
        pendingOutputRef.current.delete(tabId);
        updateTabs(() => remaining);
        setActiveTabId((current) =>
          current === tabId ? (remaining[remaining.length - 1]?.id ?? null) : current,
        );
        throw error;
      }
    },
    [nextSessionStamp, updateTabs],
  );

  const stopTab = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((item) => item.id === tabId);
      if (!tab) {
        return;
      }
      try {
        await api.stopTerminal(tab.sessionId);
        updateTabs((previous) =>
          previous.map((item) =>
            item.id === tabId && item.sessionId === tab.sessionId
              ? {
                  ...item,
                  status:
                    item.status === "running" || item.status === "starting"
                      ? "stopped"
                      : item.status,
                  exitCode: null,
                }
              : item,
          ),
        );
      } catch (error) {
        showNotice(errorMessage(error), 4200);
      }
    },
    [updateTabs],
  );

  const restartTab = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((item) => item.id === tabId);
      if (!tab) {
        return;
      }
      const stamp = nextSessionStamp();
      const sessionId = `sess-${stamp}`;
      const oldSessionId = tab.sessionId;
      const latest = commandsRef.current.find((command) => command.id === tab.commandId);
      const nextFields =
        latest && latest.kind !== "app"
          ? {
              label: commandTabLabel(latest),
              cwd: latest.cwd,
              shell: latest.shell as ShellKind,
              commandText: latest.commandText,
            }
          : { label: tab.label, cwd: tab.cwd, shell: tab.shell, commandText: tab.commandText };
      pendingOutputRef.current.delete(tabId);
      updateTabs((previous) =>
        previous.map((item) =>
          item.id === tabId
            ? { ...item, ...nextFields, sessionId, status: "starting", exitCode: null, error: null }
            : item,
        ),
      );
      setCollapsed(false);
      const sink = sinksRef.current.get(tabId);
      sink?.reset();
      try {
        await api.stopTerminal(oldSessionId).catch(() => undefined);
        if (!tabsRef.current.some((item) => item.id === tabId && item.sessionId === sessionId)) {
          return;
        }
        sink?.fit();
        const size = sink?.size() ?? { cols: INITIAL_COLS, rows: INITIAL_ROWS };
        await api.startTerminal(sessionId, tab.commandId, size.cols, size.rows);
        if (!tabsRef.current.some((item) => item.id === tabId && item.sessionId === sessionId)) {
          await api.stopTerminal(sessionId).catch(() => undefined);
          return;
        }
        updateTabs((previous) =>
          previous.map((item) =>
            item.id === tabId && item.sessionId === sessionId && item.status === "starting"
              ? { ...item, status: "running" }
              : item,
          ),
        );
      } catch (error) {
        const message = errorMessage(error);
        if (!tabsRef.current.some((item) => item.id === tabId && item.sessionId === sessionId)) {
          return;
        }
        updateTabs((previous) =>
          previous.map((item) =>
            item.id === tabId && item.sessionId === sessionId
              ? { ...item, status: "failed", error: message, exitCode: null }
              : item,
          ),
        );
        pushToTab(tabId, `\r\n\x1b[31m[Could not start command: ${message}]\x1b[0m\r\n`);
        showNotice(message, 4200);
      }
    },
    [nextSessionStamp, pushToTab, updateTabs],
  );

  const closeTab = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((item) => item.id === tabId);
      if (!tab) {
        return;
      }
      await api.stopTerminal(tab.sessionId);
      pendingOutputRef.current.delete(tabId);
      const remaining = tabsRef.current.filter((item) => item.id !== tabId);
      updateTabs(() => remaining);
      setActiveTabId((current) => {
        if (current !== tabId) {
          return current;
        }
        return remaining[remaining.length - 1]?.id ?? null;
      });
    },
    [updateTabs],
  );

  const closeAllTabs = useCallback(() => {
    pendingOutputRef.current.clear();
    updateTabs(() => []);
    setActiveTabId(null);
  }, [updateTabs]);

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId],
  );

  const value = useMemo<TerminalContextValue>(
    () => ({
      tabs,
      activeTabId,
      activeTab,
      collapsed,
      toggleCollapsed,
      setCollapsed,
      setActiveTab,
      focusTab,
      runCommandInTab,
      stopTab,
      restartTab,
      closeTab,
      closeAllTabs,
      registerSink,
    }),
    [
      tabs,
      activeTabId,
      activeTab,
      collapsed,
      toggleCollapsed,
      setActiveTab,
      focusTab,
      runCommandInTab,
      stopTab,
      restartTab,
      closeTab,
      closeAllTabs,
      registerSink,
    ],
  );

  return <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>;
}

export function useTerminal(): TerminalContextValue {
  const context = useContext(TerminalContext);
  if (!context) {
    throw new Error("useTerminal must be used inside TerminalProvider.");
  }
  return context;
}
