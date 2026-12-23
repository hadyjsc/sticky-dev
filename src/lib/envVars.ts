import type { EnvVar } from "../types";

export const MAX_ENV_VARS = 32;
export const MAX_ENV_KEY_CHARS = 128;
export const MAX_ENV_VALUE_CHARS = 4000;

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_ENV_KEYS = ["STICKYDEV_COMMAND", "WSLENV"];

export function validateEnvVars(values: EnvVar[]): string | null {
  if (values.length > MAX_ENV_VARS) {
    return `A command can have at most ${MAX_ENV_VARS} environment variables.`;
  }
  const seen = new Set<string>();
  for (const item of values) {
    const key = item.key.trim();
    if (key.length === 0) {
      return "Environment variable name cannot be empty.";
    }
    if (Array.from(key).length > MAX_ENV_KEY_CHARS) {
      return `Environment variable name is too long (maximum ${MAX_ENV_KEY_CHARS} characters).`;
    }
    if (!ENV_KEY_PATTERN.test(key)) {
      return `Environment variable name "${key}" can only use letters, digits, and underscores, and cannot start with a digit.`;
    }
    if (RESERVED_ENV_KEYS.some((reserved) => reserved.toLowerCase() === key.toLowerCase())) {
      return `Environment variable name "${key}" is reserved by StickyDev.`;
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) {
      return `Environment variable "${key}" is listed more than once.`;
    }
    seen.add(lower);
    if (Array.from(item.value).length > MAX_ENV_VALUE_CHARS) {
      return `Value for ${key} is too long (maximum ${MAX_ENV_VALUE_CHARS} characters).`;
    }
    if (item.value.includes("\0")) {
      return `Value for ${key} cannot contain a null character.`;
    }
  }
  return null;
}
