import MarkdownIt from "markdown-it";
import type { Env, Token } from "markdown-it";

import type { Theme } from "../types";
import { highlightCode } from "./highlight";
import { isAllowedExternalUrl } from "./links";

interface FenceRequest {
  lang: string;
  code: string;
}

type RenderEnv = Env & { fences: FenceRequest[] };

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

md.renderer.rules.fence = (tokens, idx, _options, env) => {
  const token = tokens[idx];
  const lang = token.info.trim().split(/\s+/)[0] || "text";
  const state = env as RenderEnv;
  const index = state.fences.push({ lang, code: token.content }) - 1;
  return `<div data-md-code="${index}"></div>`;
};

md.renderer.rules.code_block = (tokens, idx, _options, env) => {
  const state = env as RenderEnv;
  const index = state.fences.push({ lang: "text", code: tokens[idx].content }) - 1;
  return `<div data-md-code="${index}"></div>`;
};

function neutralizeLinks(tokens: Token[]): void {
  const stack: Token[] = [];
  for (const token of tokens) {
    if (token.type === "link_open") {
      stack.push(token);
    } else if (token.type === "link_close") {
      const open = stack.pop();
      if (!open) {
        continue;
      }
      const href = String(open.attrGet("href") ?? "");
      if (isAllowedExternalUrl(href)) {
        open.attrSet("rel", "noopener noreferrer");
      } else {
        open.tag = "span";
        open.attrs = [];
        token.tag = "span";
        token.attrs = [];
      }
    } else if (token.children && token.children.length > 0) {
      neutralizeLinks(token.children);
    }
  }
}

export async function renderMarkdown(source: string, theme: Theme): Promise<string> {
  const env: RenderEnv = { fences: [] };
  const tokens = md.parse(source, env);
  neutralizeLinks(tokens);
  let html = md.renderer.render(tokens, md.options, env);
  if (env.fences.length === 0) {
    return html;
  }
  const blocks = await Promise.all(
    env.fences.map(async (fence) => {
      const highlighted = await highlightCode(fence.code, fence.lang, theme);
      return `<div class="md-code">${highlighted}</div>`;
    }),
  );
  blocks.forEach((block, index) => {
    html = html.replace(`<div data-md-code="${index}"></div>`, () => block);
  });
  return html;
}

const legacyMd = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

export function markdownToHtml(source: string): string {
  const env: Env = {};
  const tokens = legacyMd.parse(source, env);
  neutralizeLinks(tokens);
  return legacyMd.renderer.render(tokens, legacyMd.options, env);
}
