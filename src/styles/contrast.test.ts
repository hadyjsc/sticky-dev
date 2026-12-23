import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { LIGHT_PALETTE_ORDER } from "../types";

type Palette = Record<string, string>;

function parsePalettes(css: string): Record<string, Palette> {
  const colours: Record<string, Palette> = {};
  const stack: string[] = [];
  let current: { key: string; tokens: Palette } | null = null;
  for (const rawLine of css.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.endsWith("{")) {
      stack.push(line.slice(0, -1).trim());
      current = { key: selectorKey(stack), tokens: {} };
      continue;
    }
    if (line === "}") {
      if (current?.key) {
        colours[current.key] = { ...(colours[current.key] ?? {}), ...current.tokens };
      }
      current = null;
      stack.pop();
      continue;
    }
    if (!current) {
      continue;
    }
    const match = rawLine.match(/^\s*(--[a-z-]+):\s*(#[0-9a-fA-F]{6});/);
    if (match && match[1] && match[2]) {
      current.tokens[match[1]] = match[2];
    }
  }
  return colours;
}

function selectorKey(stack: string[]): string {
  const selector = stack[stack.length - 1] ?? "";
  if (selector === "@theme inline") {
    return "";
  }
  const inMedia = stack[0]?.startsWith("@media (prefers-contrast: more)") ?? false;
  if (selector === ":root") {
    return inMedia ? "lightMore" : "light";
  }
  if (selector === ".dark") {
    return "dark";
  }
  if (selector === ".contrast") {
    return "contrast";
  }
  if (selector === ":root:not(.contrast)") {
    return "lightMore";
  }
  if (selector === "html.dark:not(.contrast)") {
    return "darkMore";
  }
  const lightPalette = selector.match(
    /^:root:where\(\[data-light-palette="([a-z]+)"\]:not\(\.dark\):not\(\.contrast\)\)$/,
  );
  if (lightPalette?.[1] && !inMedia) {
    return `light:${lightPalette[1]}`;
  }
  const lightPaletteMore = selector.match(
    /^:root:not\(\.contrast\):where\(\[data-light-palette="([a-z]+)"\]:not\(\.dark\)\)$/,
  );
  if (lightPaletteMore?.[1] && inMedia) {
    return `lightMore:${lightPaletteMore[1]}`;
  }
  return "";
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrastRatio(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

const css = readFileSync("src/styles/tokens.css", "utf8");
const base = parsePalettes(css);
const palettes: Record<string, Palette> = {
  light: base.light ?? {},
  dark: base.dark ?? {},
  contrast: base.contrast ?? {},
  lightMore: { ...(base.light ?? {}), ...(base.lightMore ?? {}) },
  darkMore: { ...(base.dark ?? {}), ...(base.darkMore ?? {}) },
};

for (const name of LIGHT_PALETTE_ORDER) {
  if (name === "amber") {
    continue;
  }
  const palette = base[`light:${name}`];
  if (!palette) {
    continue;
  }
  const lightPalette = { ...(base.light ?? {}), ...palette };
  palettes[`light:${name}`] = lightPalette;
  palettes[`lightMore:${name}`] = {
    ...lightPalette,
    ...(base.lightMore ?? {}),
    ...(base[`lightMore:${name}`] ?? {}),
  };
}

const textPairs: [string, string][] = [
  ["--on-surface", "--background"],
  ["--on-surface", "--surface-container-low"],
  ["--on-surface", "--surface-container"],
  ["--on-surface", "--surface-container-high"],
  ["--on-surface", "--surface-container-highest"],
  ["--on-surface-variant", "--background"],
  ["--on-surface-variant", "--surface-container-low"],
  ["--on-surface-variant", "--surface-container"],
  ["--on-surface-variant", "--surface-container-high"],
  ["--on-surface-variant", "--surface-container-highest"],
  ["--primary", "--background"],
  ["--primary", "--surface-container-low"],
  ["--primary", "--surface-container-high"],
  ["--primary", "--surface-container-highest"],
  ["--on-primary", "--primary"],
  ["--on-primary-container", "--primary-container"],
  ["--error", "--background"],
  ["--error", "--surface-container"],
  ["--error", "--surface-container-high"],
  ["--error", "--surface-container-highest"],
  ["--on-error", "--error"],
  ["--on-error-container", "--error-container"],
  ["--on-run-green", "--run-green"],
  ["--on-run-green-container", "--run-green-container"],
  ["--inverse-on-surface", "--inverse-surface"],
  ["--selection-text", "--selection-bg"],
  ["--on-surface", "--note-amber-bg"],
  ["--on-surface", "--note-sage-bg"],
  ["--on-surface", "--note-cobalt-bg"],
  ["--on-surface", "--note-rose-bg"],
  ["--on-surface", "--note-violet-bg"],
  ["--on-surface", "--note-slate-bg"],
];

describe("theme token contrast", () => {
  it("defines every light palette override", () => {
    for (const name of LIGHT_PALETTE_ORDER) {
      if (name === "amber") {
        continue;
      }
      expect(base[`light:${name}`], `light:${name}`).toBeDefined();
      expect(base[`lightMore:${name}`], `lightMore:${name}`).toBeDefined();
    }
  });

  for (const [name, palette] of Object.entries(palettes)) {
    const minimum = name === "contrast" ? 7 : 4.5;
    it(`meets WCAG ${name === "contrast" ? "AAA" : "AA"} for text pairs in the ${name} palette`, () => {
      const failures: string[] = [];
      for (const [foregroundToken, backgroundToken] of textPairs) {
        const foreground = palette[foregroundToken];
        const background = palette[backgroundToken];
        if (!foreground || !background) {
          failures.push(`${foregroundToken} or ${backgroundToken} is missing`);
          continue;
        }
        const ratio = contrastRatio(foreground, background);
        if (ratio < minimum) {
          failures.push(
            `${foregroundToken} ${foreground} on ${backgroundToken} ${background} is ${ratio.toFixed(2)}:1`,
          );
        }
      }
      expect(failures).toEqual([]);
    });
  }
});
