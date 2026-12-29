export const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

export const IS_WINDOWS =
  typeof navigator !== "undefined" && /Win/i.test(navigator.platform || navigator.userAgent);

export const SHORTCUTS = {
  search: IS_MAC ? "⌘K" : "Ctrl+K",
  newNote: IS_MAC ? "⌘N" : "Ctrl+N",
  newProject: IS_MAC ? "⌘⇧P" : "Ctrl+Shift+P",
  run: IS_MAC ? "⌘↵" : "Ctrl+↵",
  terminal: IS_MAC ? "⌘J" : "Ctrl+J",
  quickCapture: IS_MAC ? "⌘⌥N" : "Ctrl+Alt+N",
  shortcuts: "?",
  escape: "Esc",
};

export function isModKey(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey;
}

export interface ShortcutEntry {
  label: string;
  keys: string[];
}

export interface ShortcutGroup {
  title: string;
  entries: ShortcutEntry[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "General",
    entries: [
      { label: "Open quick search", keys: [SHORTCUTS.search] },
      {
        label: "Open quick capture from any app (turn on in Settings)",
        keys: [SHORTCUTS.quickCapture],
      },
      { label: "Open keyboard shortcuts", keys: [SHORTCUTS.shortcuts] },
      { label: "Close a dialog or cancel an edit", keys: [SHORTCUTS.escape] },
    ],
  },
  {
    title: "Projects and notes",
    entries: [
      { label: "New note in the selected project", keys: [SHORTCUTS.newNote] },
      { label: "New project", keys: [SHORTCUTS.newProject] },
      { label: "Reorder the focused note or todo", keys: ["Alt+↑", "Alt+↓"] },
      {
        label: "Move a focused drag handle for a project, snippet, command, or attachment",
        keys: ["Alt+↑", "Alt+↓"],
      },
    ],
  },
  {
    title: "Commands and terminal",
    entries: [
      { label: "Show or hide the terminal dock", keys: [SHORTCUTS.terminal] },
      {
        label: "Run or confirm a command, or submit a command form",
        keys: [SHORTCUTS.run],
      },
    ],
  },
  {
    title: "Search and sticky notes",
    entries: [
      { label: "Move through quick search results", keys: ["↑", "↓"] },
      { label: "Open the highlighted search result", keys: ["Enter"] },
      { label: "Add a todo in a sticky note window", keys: [SHORTCUTS.run] },
      { label: "Save a note in quick capture", keys: [SHORTCUTS.run] },
    ],
  },
];
