import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { isDarkTheme, nextTheme, THEME_ORDER } from "../types";
import { ThemeProvider, useTheme } from "./theme";

function Probe() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme}>
      {theme}
    </button>
  );
}

function PaletteProbe() {
  const { lightPalette, setLightPalette } = useTheme();
  return (
    <div>
      <span data-testid="palette">{lightPalette}</span>
      <button type="button" onClick={() => setLightPalette("cobalt")}>
        set cobalt
      </button>
    </div>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.style.colorScheme = "";
  delete document.documentElement.dataset.lightPalette;
});

describe("theme helpers", () => {
  it("cycles dark, light, and high contrast in order", () => {
    expect(THEME_ORDER).toEqual(["dark", "light", "contrast"]);
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme("light")).toBe("contrast");
    expect(nextTheme("contrast")).toBe("dark");
    expect(isDarkTheme("dark")).toBe(true);
    expect(isDarkTheme("contrast")).toBe(true);
    expect(isDarkTheme("light")).toBe(false);
  });
});

describe("ThemeProvider", () => {
  it("cycles through dark, light, and high contrast and applies root classes", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement).not.toHaveClass("contrast");
    expect(document.documentElement.style.colorScheme).toBe("dark");

    await user.click(button);
    expect(button).toHaveTextContent("light");
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement).not.toHaveClass("contrast");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(window.localStorage.getItem("stickydev.theme")).toBe("light");

    await user.click(button);
    expect(button).toHaveTextContent("contrast");
    expect(document.documentElement).toHaveClass("contrast");
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem("stickydev.theme")).toBe("contrast");

    await user.click(button);
    expect(button).toHaveTextContent("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(document.documentElement).not.toHaveClass("contrast");
  });

  it("restores a stored high contrast preference and follows storage events", async () => {
    window.localStorage.setItem("stickydev.theme", "contrast");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByRole("button")).toHaveTextContent("contrast");
    expect(document.documentElement).toHaveClass("contrast");

    window.localStorage.setItem("stickydev.theme", "light");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "stickydev.theme", newValue: "light" }),
    );
    expect(await screen.findByText("light")).toBeInTheDocument();
    await waitFor(() => {
      expect(document.documentElement).not.toHaveClass("contrast");
      expect(document.documentElement.style.colorScheme).toBe("light");
    });
  });

  it("defaults to the amber light palette and applies and stores palette changes", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <PaletteProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("palette")).toHaveTextContent("amber");
    expect(document.documentElement.dataset.lightPalette).toBe("amber");
    expect(window.localStorage.getItem("stickydev.lightPalette")).toBe("amber");

    await user.click(screen.getByRole("button", { name: "set cobalt" }));
    expect(screen.getByTestId("palette")).toHaveTextContent("cobalt");
    expect(document.documentElement.dataset.lightPalette).toBe("cobalt");
    expect(window.localStorage.getItem("stickydev.lightPalette")).toBe("cobalt");
  });

  it("restores a stored palette and follows palette storage events", async () => {
    window.localStorage.setItem("stickydev.lightPalette", "rose");
    render(
      <ThemeProvider>
        <PaletteProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("palette")).toHaveTextContent("rose");
    expect(document.documentElement.dataset.lightPalette).toBe("rose");

    window.localStorage.setItem("stickydev.lightPalette", "violet");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "stickydev.lightPalette", newValue: "violet" }),
    );
    expect(await screen.findByText("violet")).toBeInTheDocument();
    await waitFor(() => {
      expect(document.documentElement.dataset.lightPalette).toBe("violet");
    });
  });

  it("falls back to amber when the stored palette is invalid", () => {
    window.localStorage.setItem("stickydev.lightPalette", "neon");
    render(
      <ThemeProvider>
        <PaletteProbe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("palette")).toHaveTextContent("amber");
    expect(document.documentElement.dataset.lightPalette).toBe("amber");
  });
});
