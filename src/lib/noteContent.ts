import { isAllowedExternalUrl } from "./links";
import { markdownToHtml } from "./markdown";
import { stripMarkdown } from "./text";

const HTML_START = /^\s*<(?:p|div|h[1-6]|ul|ol|table|blockquote|pre|hr|figure)\b/i;

const DISPLAY_TAGS = new Set([
  "P",
  "BR",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "DEL",
  "CODE",
  "PRE",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "HR",
  "TABLE",
  "COLGROUP",
  "COL",
  "CAPTION",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TH",
  "TD",
  "A",
  "SPAN",
]);

const DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "LINK",
  "META",
  "BASE",
  "FORM",
  "INPUT",
  "BUTTON",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "SVG",
  "MATH",
  "TEMPLATE",
  "NOSCRIPT",
  "AUDIO",
  "VIDEO",
  "SOURCE",
  "TRACK",
  "CANVAS",
]);

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TD",
  "TH",
  "TR",
  "BLOCKQUOTE",
  "PRE",
]);

export function looksLikeHtml(value: string): boolean {
  return HTML_START.test(value);
}

export function noteContentToEditorHtml(value: string): string {
  if (value.trim().length === 0) {
    return "";
  }
  return looksLikeHtml(value) ? value : markdownToHtml(value);
}

function collectNodeText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }
  const element = node as Element;
  if (element.tagName === "SCRIPT" || element.tagName === "STYLE") {
    return "";
  }
  if (element.tagName === "BR") {
    return " ";
  }
  const inner = Array.from(element.childNodes).map(collectNodeText).join("");
  return BLOCK_TAGS.has(element.tagName) ? ` ${inner} ` : inner;
}

function safeSpanStyle(element: Element, allowMinWidth: boolean): string | null {
  const raw = element.getAttribute("style") ?? "";
  let width: string | null = null;
  let minWidth: string | null = null;
  for (const part of raw.split(";")) {
    const match = /^\s*(width|min-width)\s*:\s*(\d{1,4})px\s*$/i.exec(part);
    if (!match) {
      continue;
    }
    const property = match[1].toLowerCase();
    const value = Math.min(4000, Math.max(24, Number(match[2])));
    if (property === "width") {
      width = `width: ${value}px`;
    } else if (allowMinWidth) {
      minWidth = `min-width: ${value}px`;
    }
  }
  const kept = [width, minWidth].filter((value): value is string => value !== null);
  return kept.length > 0 ? kept.join("; ") : null;
}

function safeColwidth(raw: string): string | null {
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0 || parts.length > 64) {
    return null;
  }
  if (!parts.every((part) => /^\d{1,4}$/.test(part) && Number(part) <= 4000)) {
    return null;
  }
  return parts.join(",");
}

function isTaskList(element: Element): boolean {
  return element.tagName === "UL" && element.getAttribute("data-type") === "taskList";
}

function isTaskItem(element: Element): boolean {
  return element.tagName === "LI" && element.getAttribute("data-type") === "taskItem";
}

function isCheckedTaskItem(element: Element): boolean {
  const raw = element.getAttribute("data-checked");
  return raw === "" || raw === "true";
}

function taskItemLabel(element: Element, checked: boolean): string {
  const text = collectNodeText(element).replace(/\s+/g, " ").trim();
  return `${checked ? "Completed" : "Open"} checklist item: ${text || "empty item"}`;
}

function sanitizeDisplayChildren(parent: Element): void {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      child.remove();
      continue;
    }
    const element = child as Element;
    const tag = element.tagName.toUpperCase();
    if (DROP_TAGS.has(tag)) {
      element.remove();
      continue;
    }
    if (!DISPLAY_TAGS.has(tag)) {
      sanitizeDisplayChildren(element);
      while (element.firstChild) {
        parent.insertBefore(element.firstChild, element);
      }
      element.remove();
      continue;
    }
    if (tag === "A") {
      const href = element.getAttribute("href")?.trim() ?? "";
      if (!isAllowedExternalUrl(href)) {
        const span = element.ownerDocument.createElement("span");
        while (element.firstChild) {
          span.appendChild(element.firstChild);
        }
        element.replaceWith(span);
        sanitizeDisplayChildren(span);
        continue;
      }
      for (const attr of Array.from(element.attributes)) {
        element.removeAttribute(attr.name);
      }
      element.setAttribute("href", href);
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer");
      sanitizeDisplayChildren(element);
      continue;
    }
    const taskList = isTaskList(element);
    const taskItem = isTaskItem(element);
    const taskChecked = taskItem && isCheckedTaskItem(element);
    if (taskItem) {
      for (const taskChild of Array.from(element.children)) {
        if (taskChild.tagName === "LABEL") {
          taskChild.remove();
        }
      }
    }
    const kept: [string, string][] = [];
    if (tag === "TD" || tag === "TH") {
      for (const name of ["colspan", "rowspan"]) {
        const raw = element.getAttribute(name)?.trim() ?? "";
        if (/^\d+$/.test(raw)) {
          const value = Math.min(100, Math.max(1, Number(raw)));
          if (value > 1) {
            kept.push([name, String(value)]);
          }
        }
      }
      const colwidth = safeColwidth(element.getAttribute("colwidth") ?? "");
      if (colwidth) {
        kept.push(["colwidth", colwidth]);
      }
    } else if (tag === "TABLE") {
      const style = safeSpanStyle(element, true);
      if (style) {
        kept.push(["style", style]);
      }
    } else if (tag === "COL") {
      const style = safeSpanStyle(element, true);
      if (style) {
        kept.push(["style", style]);
      }
      const width = element.getAttribute("width")?.trim() ?? "";
      if (/^\d{1,4}$/.test(width)) {
        kept.push(["width", String(Math.min(4000, Math.max(24, Number(width))))]);
      }
    } else if (tag === "OL") {
      const start = element.getAttribute("start")?.trim() ?? "";
      if (/^-?\d+$/.test(start)) {
        kept.push(["start", start]);
      }
    } else if (taskList) {
      kept.push(["data-type", "taskList"]);
    } else if (taskItem) {
      kept.push(["data-type", "taskItem"], ["data-checked", taskChecked ? "true" : "false"]);
    }
    for (const attr of Array.from(element.attributes)) {
      element.removeAttribute(attr.name);
    }
    for (const [name, value] of kept) {
      element.setAttribute(name, value);
    }
    sanitizeDisplayChildren(element);
    if (taskItem) {
      const checkbox = element.ownerDocument.createElement("input");
      checkbox.setAttribute("type", "checkbox");
      checkbox.setAttribute("disabled", "");
      if (taskChecked) {
        checkbox.setAttribute("checked", "");
      }
      checkbox.setAttribute("aria-label", taskItemLabel(element, taskChecked));
      element.insertBefore(checkbox, element.firstChild);
    }
  }
}

function wrapDisplayTables(body: HTMLElement): void {
  const tables = Array.from(body.querySelectorAll("table")).filter(
    (table) => !table.parentElement?.closest("table"),
  );
  for (const table of tables) {
    const parent = table.parentNode;
    if (!parent) {
      continue;
    }
    const wrapper = table.ownerDocument.createElement("div");
    wrapper.className = "note-table-scroll";
    wrapper.setAttribute("tabindex", "0");
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", "Scrollable note table");
    parent.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  }
}

export function noteContentDisplayHtml(value: string): string {
  if (value.trim().length === 0) {
    return "";
  }
  const source = looksLikeHtml(value) ? value : markdownToHtml(value);
  const doc = new DOMParser().parseFromString(source, "text/html");
  sanitizeDisplayChildren(doc.body);
  wrapDisplayTables(doc.body);
  return doc.body.innerHTML;
}

export function noteContentText(value: string): string {
  if (value.trim().length === 0) {
    return "";
  }
  if (!looksLikeHtml(value)) {
    return stripMarkdown(value);
  }
  const doc = new DOMParser().parseFromString(value, "text/html");
  return collectNodeText(doc.body).replace(/\s+/g, " ").trim();
}
