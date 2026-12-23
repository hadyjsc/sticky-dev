import {
  createHighlighterCore,
  type HighlighterCore,
  type LanguageRegistration,
  type ThemeRegistration,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

import type { Theme } from "../types";
import { escapeHtml } from "./text";

import typescript from "@shikijs/langs/typescript";
import javascript from "@shikijs/langs/javascript";
import bash from "@shikijs/langs/bash";
import powershell from "@shikijs/langs/powershell";
import sql from "@shikijs/langs/sql";
import json from "@shikijs/langs/json";
import rust from "@shikijs/langs/rust";
import python from "@shikijs/langs/python";
import markdown from "@shikijs/langs/markdown";
import html from "@shikijs/langs/html";
import css from "@shikijs/langs/css";
import yaml from "@shikijs/langs/yaml";
import toml from "@shikijs/langs/toml";
import csharp from "@shikijs/langs/csharp";
import cpp from "@shikijs/langs/cpp";
import java from "@shikijs/langs/java";
import go from "@shikijs/langs/go";
import dockerfile from "@shikijs/langs/dockerfile";

const stickydevDark: ThemeRegistration = {
  name: "stickydev-dark",
  type: "dark",
  colors: {
    "editor.background": "#000000",
    "editor.foreground": "#F2E3D1",
  },
  tokenColors: [
    { settings: { foreground: "#F2E3D1" } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#9C9082", fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "storage",
        "storage.type",
        "storage.modifier",
      ],
      settings: { foreground: "#E6C188" },
    },
    {
      scope: [
        "string",
        "string.quoted",
        "string.template",
        "string.regexp",
        "punctuation.definition.string",
      ],
      settings: { foreground: "#6BFF8F" },
    },
    {
      scope: [
        "constant",
        "constant.numeric",
        "constant.language",
        "constant.character",
        "support.constant",
      ],
      settings: { foreground: "#FFCDB3" },
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call.generic",
        "entity.name.method",
      ],
      settings: { foreground: "#DBC3A1" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "entity.other.inherited-class",
        "support.type",
        "support.class",
      ],
      settings: { foreground: "#FFCDB3" },
    },
    {
      scope: ["variable", "variable.other.readwrite", "meta.definition.variable.name"],
      settings: { foreground: "#F2E3D1" },
    },
    {
      scope: ["variable.parameter"],
      settings: { foreground: "#FFDEAF" },
    },
    {
      scope: ["entity.name.tag", "support.type.property-name", "meta.object-literal.key"],
      settings: { foreground: "#E6C188" },
    },
    {
      scope: ["entity.other.attribute-name"],
      settings: { foreground: "#FFCDB3" },
    },
    {
      scope: ["punctuation", "meta.brace", "punctuation.separator", "punctuation.terminator"],
      settings: { foreground: "#B6A998" },
    },
    { scope: ["invalid"], settings: { foreground: "#F97758" } },
  ],
};

const stickydevLight: ThemeRegistration = {
  name: "stickydev-light",
  type: "light",
  colors: {
    "editor.background": "#FFFFFF",
    "editor.foreground": "#3A3125",
  },
  tokenColors: [
    { settings: { foreground: "#3A3125" } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#7A6F60", fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "storage",
        "storage.type",
        "storage.modifier",
      ],
      settings: { foreground: "#7B591C" },
    },
    {
      scope: [
        "string",
        "string.quoted",
        "string.template",
        "string.regexp",
        "punctuation.definition.string",
      ],
      settings: { foreground: "#006E2F" },
    },
    {
      scope: [
        "constant",
        "constant.numeric",
        "constant.language",
        "constant.character",
        "support.constant",
      ],
      settings: { foreground: "#855337" },
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call.generic",
        "entity.name.method",
      ],
      settings: { foreground: "#6F5C40" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "entity.other.inherited-class",
        "support.type",
        "support.class",
      ],
      settings: { foreground: "#855337" },
    },
    {
      scope: ["variable", "variable.other.readwrite", "meta.definition.variable.name"],
      settings: { foreground: "#3A3125" },
    },
    {
      scope: ["variable.parameter"],
      settings: { foreground: "#624305" },
    },
    {
      scope: ["entity.name.tag", "support.type.property-name", "meta.object-literal.key"],
      settings: { foreground: "#7B591C" },
    },
    {
      scope: ["entity.other.attribute-name"],
      settings: { foreground: "#855337" },
    },
    {
      scope: ["punctuation", "meta.brace", "punctuation.separator", "punctuation.terminator"],
      settings: { foreground: "#685D4F" },
    },
    { scope: ["invalid"], settings: { foreground: "#A73B21" } },
  ],
};

const stickydevContrast: ThemeRegistration = {
  name: "stickydev-contrast",
  type: "dark",
  colors: {
    "editor.background": "#000000",
    "editor.foreground": "#FFFFFF",
  },
  tokenColors: [
    { settings: { foreground: "#FFFFFF" } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#C7C7C7", fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "storage",
        "storage.type",
        "storage.modifier",
      ],
      settings: { foreground: "#FFE066" },
    },
    {
      scope: [
        "string",
        "string.quoted",
        "string.template",
        "string.regexp",
        "punctuation.definition.string",
      ],
      settings: { foreground: "#7DFFA0" },
    },
    {
      scope: [
        "constant",
        "constant.numeric",
        "constant.language",
        "constant.character",
        "support.constant",
      ],
      settings: { foreground: "#FFB3A1" },
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call.generic",
        "entity.name.method",
      ],
      settings: { foreground: "#B8DCFF" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "entity.other.inherited-class",
        "support.type",
        "support.class",
      ],
      settings: { foreground: "#FFB3A1" },
    },
    {
      scope: ["variable", "variable.other.readwrite", "meta.definition.variable.name"],
      settings: { foreground: "#FFFFFF" },
    },
    {
      scope: ["variable.parameter"],
      settings: { foreground: "#FFF3BF" },
    },
    {
      scope: ["entity.name.tag", "support.type.property-name", "meta.object-literal.key"],
      settings: { foreground: "#FFE066" },
    },
    {
      scope: ["entity.other.attribute-name"],
      settings: { foreground: "#FFB3A1" },
    },
    {
      scope: ["punctuation", "meta.brace", "punctuation.separator", "punctuation.terminator"],
      settings: { foreground: "#E0E0E0" },
    },
    { scope: ["invalid"], settings: { foreground: "#FF9B85" } },
  ],
};

export const LANGUAGE_LABELS: Record<string, string> = {
  typescript: "typescript",
  javascript: "javascript",
  bash: "shellscript",
  powershell: "powershell",
  sql: "sql",
  json: "json",
  rust: "rust",
  python: "python",
  markdown: "markdown",
  html: "html",
  css: "css",
  yaml: "yaml",
  toml: "toml",
  csharp: "csharp",
  cpp: "cpp",
  java: "java",
  go: "go",
  dockerfile: "docker",
};

const FENCE_ALIASES: Record<string, string> = {
  ts: "typescript",
  js: "javascript",
  jsx: "javascript",
  tsx: "typescript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  ps1: "powershell",
  pwsh: "powershell",
  yml: "yaml",
  py: "python",
  md: "markdown",
  cs: "csharp",
  "c++": "cpp",
  gql: "text",
  text: "text",
  txt: "text",
  plaintext: "text",
};

const languageModules: (LanguageRegistration | LanguageRegistration[])[] = [
  typescript,
  javascript,
  bash,
  powershell,
  sql,
  json,
  rust,
  python,
  markdown,
  html,
  css,
  yaml,
  toml,
  csharp,
  cpp,
  java,
  go,
  dockerfile,
];

const languages = languageModules.flatMap((module) => (Array.isArray(module) ? module : [module]));

let highlighterPromise: Promise<HighlighterCore> | null = null;

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [stickydevDark, stickydevLight, stickydevContrast],
      langs: languages,
      engine: createJavaScriptRegexEngine(),
    }).catch((error: unknown) => {
      highlighterPromise = null;
      throw error;
    });
  }
  return highlighterPromise;
}

export function resolveLanguage(input: string): string {
  const normalized = input.trim().toLowerCase().split(/\s+/)[0] ?? "text";
  const aliased = FENCE_ALIASES[normalized] ?? normalized;
  return LANGUAGE_LABELS[aliased] ?? "text";
}

export function plainCode(code: string): string {
  return `<pre class="shiki-plain"><code>${escapeHtml(code)}</code></pre>`;
}

export async function highlightCode(code: string, language: string, theme: Theme): Promise<string> {
  if (code.length === 0) {
    return "<pre><code></code></pre>";
  }
  const shikiLanguage = resolveLanguage(language);
  if (shikiLanguage === "text") {
    return plainCode(code);
  }
  try {
    const highlighter = await getHighlighter();
    return highlighter.codeToHtml(code, {
      lang: shikiLanguage,
      theme:
        theme === "contrast"
          ? "stickydev-contrast"
          : theme === "dark"
            ? "stickydev-dark"
            : "stickydev-light",
    });
  } catch {
    return plainCode(code);
  }
}
