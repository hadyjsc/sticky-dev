import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { LIGHT_PALETTE_ORDER, nextTheme, type LightPalette, type Theme } from "../types";

const STORAGE_KEY = "stickydev.theme";
const PALETTE_STORAGE_KEY = "stickydev.lightPalette";

const THEMES: Theme[] = ["light", "dark", "contrast"];

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
  lightPalette: LightPalette;
  setLightPalette: (palette: LightPalette) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isTheme(value: string | null): value is Theme {
  return value !== null && THEMES.includes(value as Theme);
}

function isLightPalette(value: string | null): value is LightPalette {
  return value !== null && LIGHT_PALETTE_ORDER.includes(value as LightPalette);
}

function readStoredTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isTheme(stored)) {
      return stored;
    }
  } catch {
    // Storage can be unavailable; fall back to the dark-first design default.
  }
  return "dark";
}

function readStoredLightPalette(): LightPalette {
  try {
    const stored = window.localStorage.getItem(PALETTE_STORAGE_KEY);
    if (isLightPalette(stored)) {
      return stored;
    }
  } catch {
    // Storage can be unavailable; fall back to the default amber palette.
  }
  return "amber";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [lightPalette, setLightPaletteState] = useState<LightPalette>(readStoredLightPalette);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("contrast", theme === "contrast");
    root.style.colorScheme = theme === "light" ? "light" : "dark";
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Persisting the preference is best effort.
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.lightPalette = lightPalette;
    try {
      window.localStorage.setItem(PALETTE_STORAGE_KEY, lightPalette);
    } catch {
      // Persisting the preference is best effort.
    }
  }, [lightPalette]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        if (isTheme(event.newValue)) {
          setTheme(event.newValue);
        }
        return;
      }
      if (event.key === PALETTE_STORAGE_KEY && isLightPalette(event.newValue)) {
        setLightPaletteState(event.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((current) => nextTheme(current));
  }, []);

  const setLightPalette = useCallback((palette: LightPalette) => {
    setLightPaletteState(palette);
  }, []);

  const value = useMemo(
    () => ({ theme, toggleTheme, lightPalette, setLightPalette }),
    [theme, toggleTheme, lightPalette, setLightPalette],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used inside ThemeProvider.");
  }
  return context;
}
