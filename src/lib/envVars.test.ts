import { describe, expect, it } from "vitest";

import { MAX_ENV_VALUE_CHARS, MAX_ENV_VARS, validateEnvVars } from "./envVars";

describe("validateEnvVars", () => {
  it("accepts valid keys, empty values, and whitespace around keys", () => {
    expect(
      validateEnvVars([
        { key: " API_URL ", value: "https://localhost:8443" },
        { key: "_TOKEN_2", value: "" },
        { key: "spaced", value: "  value with spaces  " },
      ]),
    ).toBeNull();
  });

  it("rejects empty, malformed, reserved, and duplicate names", () => {
    expect(validateEnvVars([{ key: "   ", value: "x" }])).toMatch(/cannot be empty/);
    expect(validateEnvVars([{ key: "1BAD", value: "x" }])).toMatch(
      /letters, digits, and underscores/,
    );
    expect(validateEnvVars([{ key: "BAD-KEY", value: "x" }])).toMatch(
      /letters, digits, and underscores/,
    );
    expect(validateEnvVars([{ key: "STICKYDEV_COMMAND", value: "x" }])).toMatch(/reserved/);
    expect(validateEnvVars([{ key: "wslenv", value: "x" }])).toMatch(/reserved/);
    expect(
      validateEnvVars([
        { key: "TOKEN", value: "a" },
        { key: "token", value: "b" },
      ]),
    ).toMatch(/more than once/);
  });

  it("rejects values or lists that exceed the limits", () => {
    expect(validateEnvVars([{ key: "TOKEN", value: "x".repeat(MAX_ENV_VALUE_CHARS + 1) }])).toMatch(
      /too long/,
    );
    expect(validateEnvVars([{ key: "TOKEN", value: "a\0b" }])).toMatch(/null character/);
    const tooMany = Array.from({ length: MAX_ENV_VARS + 1 }, (_, index) => ({
      key: `KEY_${index}`,
      value: "x",
    }));
    expect(validateEnvVars(tooMany)).toMatch(/at most/);
  });
});
