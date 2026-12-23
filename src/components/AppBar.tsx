import { DOT_BG } from "../lib/colors";
import { showNotice } from "../lib/notice";
import { SHORTCUTS } from "../lib/shortcuts";
import { useTerminal } from "../state/terminal";
import { useTheme } from "../state/theme";
import { THEME_LABELS, nextTheme, type Project } from "../types";
import { DataMenu } from "./DataMenu";
import { Kbd } from "./Kbd";

interface AppBarProps {
  project: Project | null;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

const APPBAR_ICON_BUTTON_CLASS =
  "flex items-center gap-xs rounded-[6px] px-sm py-xs text-label-md text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface";

export function AppBar({ project, onOpenSearch, onOpenSettings, onOpenShortcuts }: AppBarProps) {
  const { theme, toggleTheme } = useTheme();
  const { tabs, collapsed, toggleCollapsed } = useTerminal();
  const upcomingTheme = nextTheme(theme);
  const upcomingLabel = THEME_LABELS[upcomingTheme];
  const themeIcon =
    upcomingTheme === "light" ? "light_mode" : upcomingTheme === "dark" ? "dark_mode" : "contrast";
  const hasTabs = tabs.length > 0;

  function handleTerminalToggle() {
    if (!hasTabs) {
      showNotice("No terminal tabs yet. Run a command from a note to open one.");
      return;
    }
    toggleCollapsed();
  }

  return (
    <header className="flex h-10 shrink-0 items-center justify-between border-b border-outline-variant bg-surface-container-low px-md">
      <div className="flex min-w-0 items-center gap-sm">
        <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
          sticky_note_2
        </span>
        <h1 className="text-title-sm font-headline text-on-surface">StickyDev</h1>
        <span className="mx-xs h-4 w-px bg-outline-variant" aria-hidden="true" />
        {project ? (
          <span className="flex min-w-0 items-center gap-xs">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_BG[project.color]}`}
            />
            <span className="truncate text-label-md text-on-surface-variant">{project.name}</span>
          </span>
        ) : (
          <span className="truncate text-label-md text-on-surface-variant">No project</span>
        )}
      </div>

      <div className="flex items-center gap-sm">
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Open quick search"
          aria-keyshortcuts="Control+K Meta+K"
          className="flex items-center gap-sm rounded-[6px] px-sm py-xs text-label-md text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface"
        >
          <span>Quick search</span>
          <Kbd>{SHORTCUTS.search}</Kbd>
        </button>
        <button
          type="button"
          onClick={handleTerminalToggle}
          aria-label="Toggle terminal dock"
          aria-keyshortcuts="Control+J Meta+J"
          aria-pressed={hasTabs ? !collapsed : undefined}
          title={
            hasTabs ? "Toggle terminal dock" : "Run a command from a note to open a terminal tab"
          }
          className="flex items-center gap-sm rounded-[6px] px-sm py-xs text-label-md text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            terminal
          </span>
          <span>Terminal</span>
          <Kbd>{SHORTCUTS.terminal}</Kbd>
        </button>
        <DataMenu />
        <button
          type="button"
          onClick={onOpenShortcuts}
          aria-label="Open keyboard shortcuts"
          aria-keyshortcuts="?"
          title="Keyboard shortcuts (?)"
          className={APPBAR_ICON_BUTTON_CLASS}
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            keyboard
          </span>
          <Kbd>{SHORTCUTS.shortcuts}</Kbd>
        </button>
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          title="Settings"
          className={APPBAR_ICON_BUTTON_CLASS}
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            settings
          </span>
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${upcomingLabel.toLowerCase()} theme`}
          title={`Theme: ${THEME_LABELS[theme]}. Switch to ${upcomingLabel.toLowerCase()}.`}
          className="flex items-center gap-xs rounded-[6px] px-sm py-xs text-label-md text-on-surface-variant transition-colors duration-100 ease-out hover:bg-surface-container-high hover:text-on-surface"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            {themeIcon}
          </span>
          <span>{upcomingLabel}</span>
        </button>
      </div>
    </header>
  );
}
