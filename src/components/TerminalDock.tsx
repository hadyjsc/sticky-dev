import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import { Terminal, type ITheme } from "@xterm/xterm";

import * as api from "../lib/api";
import { copyText } from "../lib/clipboard";
import { errorMessage } from "../lib/errors";
import { showNotice } from "../lib/notice";
import {
  useTerminal,
  type TerminalSink,
  type TerminalStatus,
  type TerminalTab,
} from "../state/terminal";
import { useTheme } from "../state/theme";
import { useWorkspace } from "../state/workspace";
import { isDarkTheme, type Theme } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";

const FONT_SIZE_MIN = 9;
const FONT_SIZE_MAX = 24;
const SEARCH_OPTIONS: ISearchOptions = {
  decorations: {
    matchBackground: "#7b591c",
    matchBorder: "#a57a22",
    matchOverviewRuler: "#8a6518",
    activeMatchBackground: "#e6c188",
    activeMatchBorder: "#ffdeaf",
    activeMatchColorOverviewRuler: "#e6c188",
  },
};

interface SearchResult {
  found: boolean;
  resultIndex: number;
  resultCount: number;
}

const ANSI_PALETTES = {
  light: {
    black: "#3a3125",
    red: "#a73b21",
    green: "#006e2f",
    yellow: "#7b591c",
    blue: "#2f5d8a",
    magenta: "#7a3e6d",
    cyan: "#1c6a73",
    white: "#685d4f",
    brightBlack: "#685d4f",
    brightRed: "#c24627",
    brightGreen: "#0b7f3a",
    brightYellow: "#8a6518",
    brightBlue: "#2f5d8a",
    brightMagenta: "#7a3e6d",
    brightCyan: "#1c6a73",
    brightWhite: "#3a3125",
  },
  dark: {
    black: "#2c2519",
    red: "#f97758",
    green: "#4ae176",
    yellow: "#e6c188",
    blue: "#7fb3e6",
    magenta: "#d892c9",
    cyan: "#6bc5d2",
    white: "#f2e3d1",
    brightBlack: "#7f7465",
    brightRed: "#ff9b82",
    brightGreen: "#6bff8f",
    brightYellow: "#ffdeaf",
    brightBlue: "#a9cff5",
    brightMagenta: "#eab5df",
    brightCyan: "#9adfe6",
    brightWhite: "#fff8f3",
  },
  contrast: {
    black: "#c7c7c7",
    red: "#ff9b85",
    green: "#6bff8f",
    yellow: "#ffe066",
    blue: "#8ec5ff",
    magenta: "#ffa6e0",
    cyan: "#7fe8f5",
    white: "#ffffff",
    brightBlack: "#e0e0e0",
    brightRed: "#ffc4b8",
    brightGreen: "#b3ffc4",
    brightYellow: "#fff3bf",
    brightBlue: "#c4e0ff",
    brightMagenta: "#ffd0f0",
    brightCyan: "#c9f7fc",
    brightWhite: "#ffffff",
  },
} as const;

function readCssVar(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const value = styles.getPropertyValue(name).trim();
  return value.length > 0 ? value : fallback;
}

function readTerminalTheme(theme: Theme): ITheme {
  const styles = getComputedStyle(document.documentElement);
  const dark = isDarkTheme(theme);
  const contrast = theme === "contrast";
  return {
    background: readCssVar(styles, "--surface-container-lowest", dark ? "#000000" : "#ffffff"),
    foreground: readCssVar(
      styles,
      "--on-surface",
      contrast ? "#ffffff" : dark ? "#f2e3d1" : "#3a3125",
    ),
    cursor: readCssVar(styles, "--primary", contrast ? "#ffe066" : dark ? "#e6c188" : "#7b591c"),
    cursorAccent: readCssVar(styles, "--surface-container-lowest", dark ? "#000000" : "#ffffff"),
    selectionBackground: readCssVar(
      styles,
      "--primary-container",
      contrast ? "#4f3d00" : dark ? "#694e1f" : "#fbcd84",
    ),
    selectionForeground: readCssVar(
      styles,
      "--on-primary-container",
      contrast ? "#fff3bf" : dark ? "#ffdeaf" : "#624305",
    ),
    ...ANSI_PALETTES[theme],
  };
}

function statusMeta(status: TerminalStatus): { label: string; dotClass: string } {
  switch (status) {
    case "running":
      return { label: "Running", dotClass: "bg-run-green" };
    case "starting":
      return { label: "Starting", dotClass: "bg-run-green opacity-60" };
    case "failed":
      return { label: "Failed", dotClass: "bg-error" };
    default:
      return { label: "Stopped", dotClass: "bg-outline" };
  }
}

function searchResultLabel(result: SearchResult): string {
  if (result.resultCount === 0) {
    return result.found ? "Match found" : "No matches";
  }
  if (result.resultIndex >= 0) {
    return `${result.resultIndex + 1} of ${result.resultCount}`;
  }
  return `${result.resultCount} ${result.resultCount === 1 ? "match" : "matches"}`;
}

function TerminalView({ tab, active }: { tab: TerminalTab; active: boolean }) {
  const { registerSink } = useTerminal();
  const { theme } = useTheme();
  const { settings, updateSettings } = useWorkspace();
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const searchResultRef = useRef<{ resultIndex: number; resultCount: number }>({
    resultIndex: -1,
    resultCount: 0,
  });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sessionIdRef = useRef(tab.sessionId);
  const lastSizeRef = useRef("");
  const themeRef = useRef(theme);
  const fontSizeRef = useRef(settings.terminalFontSize);
  const scrollbackRef = useRef(settings.terminalScrollback);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [fontSaving, setFontSaving] = useState(false);
  const tabId = tab.id;

  sessionIdRef.current = tab.sessionId;
  themeRef.current = theme;
  fontSizeRef.current = settings.terminalFontSize;
  scrollbackRef.current = settings.terminalScrollback;

  function runSearch(query: string, direction: "next" | "previous"): void {
    const search = searchRef.current;
    if (!search) {
      return;
    }
    if (query.length === 0) {
      search.clearDecorations();
      searchResultRef.current = { resultIndex: -1, resultCount: 0 };
      setSearchResult(null);
      return;
    }
    const found =
      direction === "previous"
        ? search.findPrevious(query, SEARCH_OPTIONS)
        : search.findNext(query, SEARCH_OPTIONS);
    const tracked = searchResultRef.current;
    // The addon clears then reselects the same match, so sync the copy button state explicitly.
    setHasSelection(termRef.current?.hasSelection() ?? false);
    setSearchResult({
      found,
      resultIndex: tracked.resultIndex,
      resultCount: tracked.resultCount,
    });
  }

  function openSearch(): void {
    setSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }

  function closeSearch(): void {
    searchRef.current?.clearDecorations();
    searchResultRef.current = { resultIndex: -1, resultCount: 0 };
    setSearchResult(null);
    setSearchQuery("");
    setSearchOpen(false);
    window.requestAnimationFrame(() => {
      termRef.current?.focus();
    });
  }

  function clearTerminal(): void {
    const term = termRef.current;
    if (!term) {
      return;
    }
    term.clear();
    if (searchQuery.length > 0) {
      runSearch(searchQuery, "next");
    } else {
      searchRef.current?.clearDecorations();
      setSearchResult(null);
    }
    term.focus();
  }

  async function copySelection(): Promise<void> {
    const term = termRef.current;
    const selection = term?.getSelection() ?? "";
    if (!selection) {
      return;
    }
    const error = await copyText(selection);
    showNotice(error ?? "Copied selection.", error ? 4200 : undefined);
    term?.focus();
  }

  async function changeFontSize(delta: number): Promise<void> {
    if (fontSaving) {
      return;
    }
    const next = Math.min(
      FONT_SIZE_MAX,
      Math.max(FONT_SIZE_MIN, settings.terminalFontSize + delta),
    );
    if (next === settings.terminalFontSize) {
      return;
    }
    setFontSaving(true);
    try {
      await updateSettings({ ...settings, terminalFontSize: next });
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      setFontSaving(false);
    }
  }

  function applySize() {
    const term = termRef.current;
    if (!term) {
      return;
    }
    const key = `${sessionIdRef.current}:${term.cols}x${term.rows}`;
    if (lastSizeRef.current === key) {
      return;
    }
    lastSizeRef.current = key;
    void api.resizeTerminal(sessionIdRef.current, term.cols, term.rows).catch(() => undefined);
  }

  function fitIfVisible() {
    const term = termRef.current;
    const fit = fitRef.current;
    const host = hostRef.current;
    if (!term || !fit || !host || host.clientWidth === 0 || host.clientHeight === 0) {
      return;
    }
    try {
      fit.fit();
    } catch {
      return;
    }
    applySize();
  }

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const term = new Terminal({
      allowProposedApi: true,
      fontFamily: '"Source Code Pro", ui-monospace, "Cascadia Mono", Consolas, monospace',
      fontSize: fontSizeRef.current,
      lineHeight: 1.35,
      cursorBlink: false,
      scrollback: scrollbackRef.current,
      screenReaderMode: true,
      theme: readTerminalTheme(themeRef.current),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    const searchResultsDisposable = search.onDidChangeResults((result) => {
      searchResultRef.current = {
        resultIndex: result.resultIndex,
        resultCount: result.resultCount,
      };
    });
    const selectionDisposable = term.onSelectionChange(() => {
      setHasSelection(term.hasSelection());
    });
    term.attachCustomKeyEventHandler((event) => {
      if (
        event.type === "keydown" &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        setSearchOpen(true);
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return false;
      }
      return true;
    });
    const dataDisposable = term.onData((data) => {
      void api.writeTerminal(sessionIdRef.current, data).catch(() => undefined);
    });
    const observer = new ResizeObserver(() => {
      fitIfVisible();
    });
    observer.observe(host);
    const sink: TerminalSink = {
      write: (data) => {
        term.write(data);
      },
      reset: () => {
        term.reset();
        search.clearDecorations();
        searchResultRef.current = { resultIndex: -1, resultCount: 0 };
        setSearchResult(null);
        setHasSelection(false);
        lastSizeRef.current = "";
      },
      fit: () => {
        fitIfVisible();
      },
      size: () => ({ cols: term.cols, rows: term.rows }),
      focus: () => {
        term.focus();
      },
    };
    const unregister = registerSink(tabId, sink);
    fitIfVisible();

    return () => {
      observer.disconnect();
      dataDisposable.dispose();
      searchResultsDisposable.dispose();
      selectionDisposable.dispose();
      unregister();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
    // The terminal instance is created once per tab mount; refs carry later prop changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerSink, tabId]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      lastSizeRef.current = "";
      fitIfVisible();
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tab.sessionId, tab.status]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (termRef.current) {
        termRef.current.options.theme = readTerminalTheme(theme);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [theme]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      term.options.fontSize = settings.terminalFontSize;
      term.options.scrollback = settings.terminalScrollback;
      lastSizeRef.current = "";
      fitIfVisible();
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.terminalFontSize, settings.terminalScrollback]);

  return (
    <div className="flex h-full w-full flex-col bg-surface-container-lowest">
      <div className="flex h-8 shrink-0 items-center justify-between gap-sm border-b border-outline-variant bg-surface-container-low px-sm">
        <div className="flex min-w-0 flex-1 items-center gap-xs">
          <button
            type="button"
            className="icon-btn h-6 shrink-0 gap-1 px-xs py-0 text-label-sm"
            onClick={openSearch}
            aria-label="Search terminal output"
            title="Search terminal (Ctrl+F)"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              search
            </span>
            <span>Find</span>
          </button>
          {searchOpen ? (
            <>
              <div className="relative min-w-0 max-w-[300px] flex-1">
                <span
                  className="material-symbols-outlined pointer-events-none absolute top-1/2 left-1.5 -translate-y-1/2 text-[15px] text-on-surface-variant"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSearchQuery(value);
                    runSearch(value, "next");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      runSearch(searchQuery, event.shiftKey ? "previous" : "next");
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      closeSearch();
                    }
                  }}
                  placeholder="Find in terminal"
                  aria-label="Find in terminal output"
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="field h-6 min-w-0 py-0 pr-xs pl-7 font-mono text-mono-sm"
                />
              </div>
              {searchQuery.length > 0 && searchResult ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="shrink-0 font-mono text-mono-sm text-on-surface-variant tabular-nums"
                >
                  {searchResultLabel(searchResult)}
                </span>
              ) : null}
              <button
                type="button"
                className="icon-btn h-6 w-6 shrink-0 px-0"
                onClick={() => runSearch(searchQuery, "previous")}
                disabled={searchQuery.length === 0}
                aria-label="Previous match"
                title="Previous match (Shift+Enter)"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  keyboard_arrow_up
                </span>
              </button>
              <button
                type="button"
                className="icon-btn h-6 w-6 shrink-0 px-0"
                onClick={() => runSearch(searchQuery, "next")}
                disabled={searchQuery.length === 0}
                aria-label="Next match"
                title="Next match (Enter)"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  keyboard_arrow_down
                </span>
              </button>
              <button
                type="button"
                className="icon-btn h-6 w-6 shrink-0 px-0"
                onClick={closeSearch}
                aria-label="Close search"
                title="Close search (Esc)"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  close
                </span>
              </button>
            </>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-xs">
          <button
            type="button"
            className="icon-btn h-6 gap-1 px-xs py-0 text-label-sm"
            onClick={() => void copySelection()}
            disabled={!hasSelection}
            aria-label="Copy selection"
            title="Copy selection"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              content_copy
            </span>
            <span>Copy</span>
          </button>
          <button
            type="button"
            className="icon-btn h-6 gap-1 px-xs py-0 text-label-sm"
            onClick={clearTerminal}
            aria-label="Clear terminal"
            title="Clear terminal output"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              clear_all
            </span>
            <span>Clear</span>
          </button>
          <span className="mx-0.5 h-4 w-px bg-outline-variant" aria-hidden="true" />
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              className="icon-btn h-6 w-6 px-0"
              onClick={() => void changeFontSize(-1)}
              disabled={fontSaving || settings.terminalFontSize <= FONT_SIZE_MIN}
              aria-label="Decrease terminal font size"
              title="Decrease font size"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                remove
              </span>
            </button>
            <span
              className="min-w-[44px] text-center font-mono text-mono-sm text-on-surface-variant tabular-nums"
              aria-live="polite"
              title="Terminal font size"
            >
              {settings.terminalFontSize} pt
            </span>
            <button
              type="button"
              className="icon-btn h-6 w-6 px-0"
              onClick={() => void changeFontSize(1)}
              disabled={fontSaving || settings.terminalFontSize >= FONT_SIZE_MAX}
              aria-label="Increase terminal font size"
              title="Increase font size"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                add
              </span>
            </button>
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 p-sm">
        <div ref={hostRef} className="h-full w-full" />
      </div>
    </div>
  );
}

export function TerminalDock() {
  const {
    tabs,
    activeTab,
    collapsed,
    toggleCollapsed,
    setActiveTab,
    focusTab,
    stopTab,
    restartTab,
    closeTab,
  } = useTerminal();
  const [checkingCloseTabId, setCheckingCloseTabId] = useState<string | null>(null);
  const [pendingClose, setPendingClose] = useState<TerminalTab | null>(null);
  const [closingTab, setClosingTab] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const closeCheckRef = useRef(false);

  useEffect(() => {
    if (!collapsed) {
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-terminal-dock]")) {
      active.blur();
    }
  }, [collapsed]);

  useEffect(() => {
    if (!pendingClose) {
      return;
    }
    if (
      !tabs.some((tab) => tab.id === pendingClose.id && tab.sessionId === pendingClose.sessionId)
    ) {
      setPendingClose(null);
      setCloseError(null);
    }
  }, [pendingClose, tabs]);

  if (tabs.length === 0 || activeTab === null) {
    return null;
  }

  const current = activeTab;
  const canStop = current.status === "running";
  const canRestart = current.status !== "starting";
  const closeDisabled = checkingCloseTabId !== null || closingTab;

  async function requestCloseTab(tab: TerminalTab) {
    if (closeCheckRef.current || closingTab) {
      return;
    }
    closeCheckRef.current = true;
    setCheckingCloseTabId(tab.id);
    try {
      const running = tab.status === "starting" || (await api.terminalIsRunning(tab.sessionId));
      if (running) {
        setPendingClose(tab);
        setCloseError(null);
        return;
      }
      await closeTab(tab.id);
    } catch (error) {
      showNotice(errorMessage(error), 4200);
    } finally {
      closeCheckRef.current = false;
      setCheckingCloseTabId(null);
    }
  }

  async function confirmCloseTab() {
    if (!pendingClose || closingTab) {
      return;
    }
    setClosingTab(true);
    setCloseError(null);
    try {
      await closeTab(pendingClose.id);
      setPendingClose(null);
    } catch (error) {
      setCloseError(errorMessage(error));
    } finally {
      setClosingTab(false);
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setActiveTab(nextTab.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`terminal-tab-${nextTab.id}`)?.focus();
    });
  }

  return (
    <footer
      data-terminal-dock
      className="flex shrink-0 flex-col border-t border-outline-variant bg-surface-container-lowest"
    >
      <div
        className={`flex h-9 shrink-0 items-center justify-between gap-sm bg-surface-container-low px-md ${
          collapsed ? "" : "border-b border-outline-variant"
        }`}
      >
        <div
          role="tablist"
          aria-label="Terminal tabs"
          className="flex min-w-0 flex-1 items-center gap-xs overflow-x-auto"
        >
          {tabs.map((tab, index) => {
            const active = tab.id === current.id;
            const meta = statusMeta(tab.status);
            return (
              <div
                key={tab.id}
                className={`inline-flex shrink-0 items-center rounded-t ${
                  active
                    ? "border-t-2 border-primary bg-surface-container-lowest text-on-surface"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  id={`terminal-tab-${tab.id}`}
                  aria-selected={active}
                  aria-controls={`terminal-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  title={`${tab.label} in ${tab.cwd}`}
                  onClick={() => {
                    if (active) {
                      focusTab(tab.id);
                    } else {
                      setActiveTab(tab.id);
                    }
                  }}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className="inline-flex max-w-[220px] items-center gap-sm px-sm py-xs"
                >
                  <span
                    role="img"
                    aria-label={meta.label}
                    className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`}
                  />
                  <span className="truncate font-mono text-mono-sm">{tab.label}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Close terminal tab ${tab.label}`}
                  title="Close tab"
                  disabled={closeDisabled}
                  onClick={() => {
                    void requestCloseTab(tab);
                  }}
                  className="mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                    close
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-xs">
          <button
            type="button"
            onClick={() => {
              void restartTab(current.id);
            }}
            disabled={!canRestart}
            aria-label={`Restart ${current.label}`}
            title="Restart command"
            className="inline-flex items-center gap-xs rounded border border-outline-variant bg-surface-container px-sm py-0.5 font-label text-label-sm text-on-surface transition-colors duration-100 ease-out hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              restart_alt
            </span>
            <span>Restart</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void stopTab(current.id);
            }}
            disabled={!canStop}
            aria-label={`Stop ${current.label}`}
            className="inline-flex items-center gap-xs rounded bg-error-container px-sm py-0.5 text-on-error-container transition-opacity duration-100 ease-out hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-label-md" aria-hidden="true">
              stop
            </span>
            <span className="font-label text-label-sm">Stop</span>
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand terminal dock" : "Collapse terminal dock"}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand terminal dock" : "Collapse terminal dock"}
            className="rounded p-xs text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
              {collapsed ? "keyboard_arrow_up" : "keyboard_arrow_down"}
            </span>
          </button>
        </div>
      </div>

      {/* Panels stay mounted while collapsed so scrollback survives. */}
      <div className={collapsed ? "hidden" : "h-[220px]"}>
        {tabs.map((tab) => {
          const active = tab.id === current.id;
          return (
            <div
              key={tab.id}
              id={`terminal-panel-${tab.id}`}
              role="tabpanel"
              aria-labelledby={`terminal-tab-${tab.id}`}
              hidden={!active}
              className="h-full w-full"
            >
              <TerminalView tab={tab} active={active && !collapsed} />
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={pendingClose !== null}
        title="Close running terminal?"
        description={
          pendingClose
            ? `"${pendingClose.label}" is still running. Confirming stops the process and its child processes, then closes this tab.`
            : ""
        }
        confirmLabel="Stop and close tab"
        icon="warning"
        tone="danger"
        busy={closingTab}
        error={closeError}
        onCancel={() => {
          if (closingTab) {
            return;
          }
          setPendingClose(null);
          setCloseError(null);
        }}
        onConfirm={() => {
          void confirmCloseTab();
        }}
      >
        {pendingClose ? (
          <div className="flex min-w-0 flex-col gap-xs">
            <div className="flex items-start gap-xs text-on-surface-variant">
              <span className="material-symbols-outlined text-label-md" aria-hidden="true">
                folder
              </span>
              <span className="min-w-0 break-all font-mono text-mono-sm">{pendingClose.cwd}</span>
            </div>
            <div className="rounded-md border border-outline-variant bg-surface-container-lowest p-sm">
              <code className="block max-h-[120px] overflow-y-auto whitespace-pre-wrap break-words font-mono text-mono-sm text-on-surface">
                {pendingClose.commandText}
              </code>
            </div>
          </div>
        ) : null}
      </ConfirmDialog>
    </footer>
  );
}
