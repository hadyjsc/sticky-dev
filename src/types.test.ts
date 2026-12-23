import { describe, expect, it } from "vitest";

import { SHELL_LABELS, UNIX_SHELLS, WINDOWS_SHELLS, shellOptionsFor } from "./types";

describe("shellOptionsFor", () => {
  it("falls back to Windows shells when availability is missing or empty", () => {
    expect(shellOptionsFor(undefined)).toEqual(WINDOWS_SHELLS);
    expect(shellOptionsFor([])).toEqual(WINDOWS_SHELLS);
  });

  it("returns only the shells available on the current platform", () => {
    expect(shellOptionsFor(UNIX_SHELLS)).toEqual(["bash", "zsh"]);
    expect(shellOptionsFor(WINDOWS_SHELLS)).toEqual(["powershell", "cmd", "wsl"]);
  });

  it("keeps an existing command shell selectable when the platform does not offer it", () => {
    expect(shellOptionsFor(UNIX_SHELLS, "bash")).toEqual(["bash", "zsh"]);
    expect(shellOptionsFor(UNIX_SHELLS, "powershell")).toEqual(["bash", "zsh", "powershell"]);
  });

  it("labels every shell", () => {
    expect(SHELL_LABELS).toEqual({
      powershell: "PowerShell",
      cmd: "Command Prompt",
      wsl: "WSL",
      bash: "Bash",
      zsh: "Zsh",
    });
  });
});
