import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTheme } from "../state/theme";
import { useWorkspace } from "../state/workspace";
import { DEFAULT_SETTINGS, type LightPalette } from "../types";
import { SettingsDialog } from "./SettingsDialog";

vi.mock("../state/workspace", () => ({
  useWorkspace: vi.fn(),
}));

vi.mock("../state/theme", () => ({
  useTheme: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

const workspaceMock = vi.mocked(useWorkspace);
const themeMock = vi.mocked(useTheme);
const setLightPalette = vi.fn();

function themeValue(lightPalette: LightPalette = "amber") {
  return {
    theme: "dark",
    toggleTheme: vi.fn(),
    lightPalette,
    setLightPalette,
  } as unknown as ReturnType<typeof useTheme>;
}

beforeEach(() => {
  vi.clearAllMocks();
  workspaceMock.mockReturnValue({
    settings: DEFAULT_SETTINGS,
    updateSettings: vi.fn(),
  } as unknown as ReturnType<typeof useWorkspace>);
  themeMock.mockReturnValue(themeValue());
});

function renderSettings(overrides: Partial<Parameters<typeof SettingsDialog>[0]> = {}) {
  const props: Parameters<typeof SettingsDialog>[0] = {
    open: true,
    onClose: vi.fn(),
    updateStatus: { currentVersion: "0.2.0", configured: true },
    checkingForUpdates: false,
    onCheckForUpdates: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<SettingsDialog {...props} />) };
}

describe("SettingsDialog updates section", () => {
  it("shows the current version and starts a manual update check", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings();

    expect(screen.getByRole("heading", { name: "Updates" })).toBeInTheDocument();
    expect(screen.getByText("Version 0.2.0")).toBeInTheDocument();
    expect(
      screen.getByText(
        "StickyDev checks for updates when it starts. Updates are verified before they install.",
      ),
    ).toBeInTheDocument();

    const button = screen.getByRole("button", { name: /Check for updates/ });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(props.onCheckForUpdates).toHaveBeenCalledTimes(1);
  });

  it("explains when updates are not configured and disables the check", () => {
    renderSettings({
      updateStatus: { currentVersion: "0.2.0", configured: false },
    });

    expect(screen.getByText("Updates are not configured in this build.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Check for updates/ })).toBeDisabled();
  });

  it("disables the check and shows progress while a check is running", () => {
    renderSettings({ checkingForUpdates: true });

    const button = screen.getByRole("button", { name: /Checking…/ });
    expect(button).toBeDisabled();
    expect(screen.getByText("progress_activity")).toBeInTheDocument();
  });
});

describe("SettingsDialog shells", () => {
  it("shows only shells available on the current platform", () => {
    workspaceMock.mockReturnValue({
      settings: { ...DEFAULT_SETTINGS, defaultShell: "zsh" },
      availableShells: ["bash", "zsh"],
      updateSettings: vi.fn(),
    } as unknown as ReturnType<typeof useWorkspace>);
    renderSettings();

    const select = screen.getByLabelText("Default shell");
    const options = Array.from(select.querySelectorAll("option")).map(
      (option) => option.textContent,
    );
    expect(options).toEqual(["Bash", "Zsh"]);
    expect(select).toHaveValue("zsh");
  });

  it("falls back to an available shell when the saved default is not offered", () => {
    workspaceMock.mockReturnValue({
      settings: { ...DEFAULT_SETTINGS, defaultShell: "powershell" },
      availableShells: ["bash", "zsh"],
      updateSettings: vi.fn(),
    } as unknown as ReturnType<typeof useWorkspace>);
    renderSettings();

    const select = screen.getByLabelText("Default shell");
    expect(select).toHaveValue("bash");
    expect(select.querySelectorAll("option")).toHaveLength(2);
  });
});

describe("SettingsDialog appearance", () => {
  it("shows all light palettes and applies the selected palette on save", async () => {
    const user = userEvent.setup();
    const updateSettings = vi.fn().mockResolvedValue(DEFAULT_SETTINGS);
    workspaceMock.mockReturnValue({
      settings: DEFAULT_SETTINGS,
      updateSettings,
    } as unknown as ReturnType<typeof useWorkspace>);
    themeMock.mockReturnValue(themeValue("sage"));
    const { props } = renderSettings();

    expect(screen.getByRole("heading", { name: "Appearance" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    expect(screen.getByRole("radio", { name: "Sage" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Cobalt" }));
    expect(screen.getByRole("radio", { name: "Cobalt" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Sage" })).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1));
    expect(setLightPalette).toHaveBeenCalledWith("cobalt");
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the current palette when saving settings fails", async () => {
    const user = userEvent.setup();
    const updateSettings = vi.fn().mockRejectedValue(new Error("Save failed."));
    workspaceMock.mockReturnValue({
      settings: DEFAULT_SETTINGS,
      updateSettings,
    } as unknown as ReturnType<typeof useWorkspace>);
    const { props } = renderSettings();

    await user.click(screen.getByRole("radio", { name: "Rose" }));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Save failed.");
    expect(setLightPalette).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe("SettingsDialog quick capture", () => {
  it("saves the global shortcut preference when it is turned on", async () => {
    const user = userEvent.setup();
    const updateSettings = vi.fn().mockResolvedValue(DEFAULT_SETTINGS);
    workspaceMock.mockReturnValue({
      settings: DEFAULT_SETTINGS,
      updateSettings,
    } as unknown as ReturnType<typeof useWorkspace>);
    const { props } = renderSettings();

    const checkbox = screen.getByRole("checkbox", { name: /Open quick capture with/ });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ globalShortcutEnabled: true }),
      ),
    );
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open and shows the error when registration fails", async () => {
    const user = userEvent.setup();
    const updateSettings = vi
      .fn()
      .mockRejectedValue(
        new Error("Could not register the global shortcut CommandOrControl+Alt+N."),
      );
    workspaceMock.mockReturnValue({
      settings: DEFAULT_SETTINGS,
      updateSettings,
    } as unknown as ReturnType<typeof useWorkspace>);
    const { props } = renderSettings();

    await user.click(screen.getByRole("checkbox", { name: /Open quick capture with/ }));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not register the global shortcut CommandOrControl+Alt+N.",
    );
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
