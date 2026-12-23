import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  console.error("The StickyDev end-to-end harness currently targets Windows only.");
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.env.STICKYDEV_E2E_EXE
  ? path.resolve(process.env.STICKYDEV_E2E_EXE)
  : path.join(ROOT, "src-tauri", "target", "release", "stickydev.exe");
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const BLOCKED_MESSAGE = "Blocked link. Only http, https, and mailto links can open.";
const WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "stickydev-e2e-"));
fs.writeFileSync(path.join(WORK_DIR, "e2e-note.txt"), "stickydev e2e fixture\n");

const ISOLATED_DIRS = [
  {
    label: "app data",
    original: path.join(
      process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"),
      "dev.stickydev.desktop",
    ),
  },
  {
    label: "WebView2 data",
    original: path.join(
      process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
      "dev.stickydev.desktop",
    ),
  },
];

const PROJECT_INITIAL = "E2E Project";
const PROJECT_FINAL = "E2E Project Edited";
const NOTE_INITIAL = "E2E Note";
const NOTE_FINAL = "E2E Note Edited";
const TODO_INITIAL = "Verify links";
const TODO_FINAL = "Verify links updated";
const STICKY_TODO = "Added from sticky";
const COMMAND_TITLE = "E2E echo";
const TEMPLATE_NAME = "E2E template";
const QUICK_TITLE = "E2E quick capture";
const QUICK_TODO = "Follow up from capture";
const TERMINAL_TOKEN = "e2e-ok-token";
const COMMAND_ENV_KEY = "E2E_MODE";
const COMMAND_ENV_VALUE = "e2e-env-token";
const COMMAND_TEXT = `echo ${TERMINAL_TOKEN} && set ${COMMAND_ENV_KEY}`;
const ALLOWED_LINK = "https://example.com/e2e";
const LINK_BODY = [
  `[allowed docs](${ALLOWED_LINK})`,
  "[blocked ftp](ftp://example.com/secret)",
  "[blocked relative](local-file.html)",
  "[blocked js](javascript:alert(1))",
].join("\n\n");
const EDITED_LINK_BODY = `${LINK_BODY}\n\nLine after edit.`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let PORT = 0;
let appProc = null;
let appExit = null;
let appSpawnError = null;
let appOutput = "";
let mainCdp = null;
let stickyCdp = null;
let quickCdp = null;
let mainTargetId = null;
let stickyTargetId = null;
let cleanupPromise = null;
let cleanupErrors = 0;
const movedDirs = [];
const preexistingDirs = ISOLATED_DIRS.filter((item) => fs.existsSync(item.original)).map(
  (item) => item.original,
);

function assert(condition, message, details = null) {
  if (!condition) {
    throw new Error(details === null ? message : `${message}: ${JSON.stringify(details, null, 2)}`);
  }
}

function snapshotPage() {
  const clean = (value, max) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return JSON.stringify({
    title: document.title,
    readyState: document.readyState,
    active: (() => {
      const element = document.activeElement;
      return element
        ? {
            tag: element.tagName,
            id: element.id,
            aria: element.getAttribute("aria-label"),
            text: clean(element.textContent, 80),
          }
        : null;
    })(),
    dialogs: [...document.querySelectorAll("dialog[open]")].map((dialog) =>
      clean(dialog.innerText, 400),
    ),
    allDialogs: [...document.querySelectorAll("dialog")].map((dialog) => ({
      open: dialog.open,
      display: getComputedStyle(dialog).display,
    })),
    runButtons: [...document.querySelectorAll('[aria-label^="Run command"]')].map((button) => ({
      label: button.getAttribute("aria-label"),
      disabled: button.disabled,
      rects: button.getClientRects().length,
    })),
    alerts: [...document.querySelectorAll('[role="alert"]')].map((node) =>
      clean(node.textContent, 300),
    ),
    notice: clean(
      document.querySelector('div[role="status"][aria-atomic="true"]')?.textContent,
      300,
    ),
    terminal: clean(document.querySelector("[data-terminal-dock] .xterm-rows")?.textContent, 500),
    text: clean(document.body?.innerText, 1800),
  });
}

class Cdp {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.closed = false;
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve(), { once: true });
      this.ws.addEventListener(
        "error",
        () => reject(new Error("Could not connect to the WebView2 debugging target.")),
        { once: true },
      );
    });
    this.ws.addEventListener("message", (event) => this.handleMessage(event.data));
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        pending.reject(new Error("CDP connection closed."));
      }
      this.pending.clear();
    });
  }

  static async connect(url) {
    const cdp = new Cdp(url);
    await cdp.ready;
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    return cdp;
  }

  handleMessage(data) {
    let message;
    try {
      message = JSON.parse(typeof data === "string" ? data : String(data));
    } catch {
      return;
    }
    if (message.id && this.pending.has(message.id)) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(new Error(message.error.message ?? "CDP request failed."));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params?.exceptionDetails;
      const text = details?.exception?.description ?? details?.text ?? "Unknown page exception";
      this.consoleErrors.push(`exception: ${text}`);
    } else if (message.method === "Log.entryAdded") {
      const entry = message.params?.entry;
      if (entry?.level === "error") {
        this.consoleErrors.push(`log: ${entry.text}`);
      }
    } else if (message.method === "Runtime.consoleAPICalled") {
      const type = message.params?.type;
      if (type === "error" || type === "assert") {
        const text = (message.params.args ?? [])
          .map((arg) => arg.value ?? arg.description ?? arg.type ?? "")
          .join(" ");
        this.consoleErrors.push(`console.${type}: ${text}`);
      }
    }
  }

  send(method, params = {}) {
    if (this.closed) {
      return Promise.reject(new Error("CDP connection is closed."));
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      const details = response.exceptionDetails;
      throw new Error(details.exception?.description ?? details.text ?? "Evaluation failed.");
    }
    return response.result?.value;
  }

  async snapshot() {
    try {
      return await this.evaluate(`(${snapshotPage.toString()})()`);
    } catch (error) {
      return `unavailable (${error?.message ?? error})`;
    }
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // The target may already be gone.
    }
  }
}

function buildExpression(fn, args) {
  const serializedArgs = args.map((arg) => JSON.stringify(arg)).join(", ");
  return `(${fn.toString()})(${serializedArgs})`;
}

async function page(cdp, fn, ...args) {
  return await cdp.evaluate(buildExpression(fn, args));
}

async function waitFor(cdp, fn, args, label, timeout = 10000) {
  const expression = buildExpression(fn, args);
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    if (cdp.closed) {
      break;
    }
    try {
      const value = await cdp.evaluate(expression);
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(80);
  }
  const snapshot = await cdp.snapshot();
  const detail = lastError ? ` Last error: ${lastError.message}` : "";
  const consoleErrors =
    cdp.consoleErrors.length > 0 ? `\nConsole errors:\n${cdp.consoleErrors.join("\n")}` : "";
  throw new Error(
    `Timed out waiting for ${label}.${detail}\nPage snapshot: ${snapshot}${consoleErrors}`,
  );
}

async function waitForText(cdp, text, rootSelector = null, timeout = 10000) {
  await waitFor(
    cdp,
    ({ text, rootSelector }) => {
      const root = rootSelector ? document.querySelector(rootSelector) : document.body;
      return !!root && (root.textContent ?? "").includes(text);
    },
    [{ text, rootSelector }],
    `text "${text}"${rootSelector ? ` in ${rootSelector}` : ""}`,
    timeout,
  );
}

async function waitForNotice(cdp, message, timeout = 10000) {
  await waitFor(
    cdp,
    (message) => {
      const region = document.querySelector('div[role="status"][aria-atomic="true"]');
      return !!region && (region.textContent ?? "").includes(message);
    },
    [message],
    `notice "${message}"`,
    timeout,
  );
}

async function clickAria(cdp, label, rootSelector = null) {
  await waitFor(
    cdp,
    ({ label, rootSelector }) => {
      const root = rootSelector ? document.querySelector(rootSelector) : document;
      if (!root) {
        return false;
      }
      const match = [...root.querySelectorAll("[aria-label]")].find(
        (el) =>
          el.getAttribute("aria-label") === label && el.getClientRects().length > 0 && !el.disabled,
      );
      if (!match) {
        return false;
      }
      match.click();
      return true;
    },
    [{ label, rootSelector }],
    `clickable aria label "${label}"`,
  );
}

async function clickText(cdp, text, rootSelector = null) {
  await waitFor(
    cdp,
    ({ text, rootSelector }) => {
      const root = rootSelector ? document.querySelector(rootSelector) : document.body;
      if (!root) {
        return false;
      }
      const controls = [...root.querySelectorAll("button, [role='menuitem'], [role='tab']")];
      const match = controls.find((el) => {
        if (el.disabled || el.getClientRects().length === 0) {
          return false;
        }
        const clone = el.cloneNode(true);
        clone.querySelectorAll(".material-symbols-outlined, kbd").forEach((node) => node.remove());
        const label = (clone.textContent ?? "").replace(/\s+/g, " ").trim();
        return label === text;
      });
      if (!match) {
        return false;
      }
      match.click();
      return true;
    },
    [{ text, rootSelector }],
    `clickable text "${text}"${rootSelector ? ` in ${rootSelector}` : ""}`,
  );
}

async function clickSelector(cdp, selector) {
  await waitFor(
    cdp,
    (selector) => {
      const el = document.querySelector(selector);
      if (!el || el.disabled || el.getClientRects().length === 0) {
        return false;
      }
      el.click();
      return true;
    },
    [selector],
    `clickable ${selector}`,
  );
}

async function clickSelectorWithMouse(cdp, selector) {
  const point = await page(
    cdp,
    (selector) => {
      const el = document.querySelector(selector);
      if (!(el instanceof HTMLElement) || el.disabled || el.getClientRects().length === 0) {
        return null;
      }
      el.scrollIntoView({ block: "center" });
      const rect = el.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    selector,
  );
  assert(point, `Could not locate clickable ${selector} for a mouse click.`);
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

async function selectLineInElement(cdp, selector) {
  const point = await page(
    cdp,
    (selector) => {
      const el = document.querySelector(selector);
      if (!(el instanceof HTMLElement) || el.getClientRects().length === 0) {
        return null;
      }
      el.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.selectNodeContents(el);
      const rect = range.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return null;
      }
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    selector,
  );
  assert(point, `Could not locate ${selector} text for selection.`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await waitFor(
    cdp,
    () => document.activeElement?.id === "note-content-body",
    [],
    "note content editor focused before selecting text",
  );
  await pressKey(cdp, "End", "End", 35);
  await pressKey(cdp, "Home", "Home", 36, 8);
}

function readSystemClipboard() {
  const commands = [
    ["Get-Clipboard -Raw"],
    ["Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetText()"],
  ];
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    for (const [command] of commands) {
      try {
        const args = ["-NoProfile", "-Command", command];
        if (command.includes("System.Windows.Forms")) {
          args.splice(1, 0, "-STA");
        }
        return execFileSync("powershell", args, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        lastError = error;
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 125);
  }
  throw lastError;
}

async function readClipboard(cdp) {
  try {
    return readSystemClipboard();
  } catch (systemError) {
    await cdp.send("Page.bringToFront").catch(() => undefined);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);
    const result = await page(cdp, async () => {
      try {
        return { ok: true, text: await navigator.clipboard.readText() };
      } catch (error) {
        return { ok: false, text: error instanceof Error ? error.message : String(error) };
      }
    });
    assert(
      result.ok,
      `Could not read the system clipboard: ${result.text} (${systemError?.message ?? "unknown error"})`,
    );
    return result.text;
  }
}

async function setField(cdp, selector, value) {
  await waitFor(
    cdp,
    ({ selector, value }) => {
      const el = document.querySelector(selector);
      if (
        !(
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement
        ) ||
        el.disabled
      ) {
        return false;
      }
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : el instanceof HTMLSelectElement
            ? HTMLSelectElement.prototype
            : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (!setter) {
        return false;
      }
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return el.value === value;
    },
    [{ selector, value }],
    `field ${selector}`,
  );
}

async function blurField(cdp, selector) {
  const blurred = await page(
    cdp,
    (selector) => {
      const el = document.querySelector(selector);
      if (!(el instanceof HTMLElement)) {
        return false;
      }
      el.focus();
      el.blur();
      return true;
    },
    selector,
  );
  assert(blurred, `Could not blur field ${selector}.`);
  await sleep(100);
}

async function focusEditor(cdp) {
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      if (!(editor instanceof HTMLElement) || !editor.isContentEditable) {
        return false;
      }
      editor.focus();
      return document.activeElement === editor;
    },
    [],
    "note content editor focused",
  );
}

async function pressKey(cdp, key, code, virtualKeyCode, modifiers = 0) {
  const params = {
    key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
    modifiers,
  };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
}

async function insertText(cdp, text) {
  await cdp.send("Input.insertText", { text });
}

async function selectAllEditorText(cdp) {
  await pressKey(cdp, "a", "KeyA", 65, 2);
}

async function listTargets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) {
    throw new Error(`CDP target list returned HTTP ${response.status}.`);
  }
  return await response.json();
}

async function waitForTarget(port, predicate, label, timeout = 45000) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    if (appSpawnError) {
      throw new Error(`Could not start the app: ${appSpawnError.message}`);
    }
    if (appExit) {
      throw new Error(
        `App exited before ${label} was available (code ${appExit.code}, signal ${appExit.signal}).\nApp output:\n${appOutput}`,
      );
    }
    try {
      const targets = await listTargets(port);
      const match = targets.find((target) => target.type === "page" && predicate(target));
      if (match) {
        return match;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  const detail = lastError ? ` Last error: ${lastError.message}` : "";
  throw new Error(`Timed out waiting for ${label}.${detail}\nApp output:\n${appOutput}`);
}

async function waitForTargetGone(port, targetId, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    let targets = [];
    try {
      targets = await listTargets(port);
    } catch {
      // Treat an unreachable list as no matching target while the app shuts down.
    }
    if (!targets.some((target) => target.id === targetId)) {
      return;
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

function assertNoConsoleErrors(cdp, label) {
  if (cdp.consoleErrors.length > 0) {
    throw new Error(`${label} reported console errors:\n${cdp.consoleErrors.join("\n")}`);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : null;
      server.close(() => {
        if (port === null) {
          reject(new Error("Could not allocate a debugging port."));
        } else {
          resolve(port);
        }
      });
    });
  });
}

function isolateAppData() {
  const stamp = `${process.pid}-${Date.now()}`;
  for (const item of ISOLATED_DIRS) {
    if (!fs.existsSync(item.original)) {
      continue;
    }
    const backup = `${item.original}.e2e-backup-${stamp}`;
    try {
      fs.renameSync(item.original, backup);
    } catch (error) {
      throw new Error(
        `Could not move existing ${item.label} at ${item.original} aside. Close StickyDev and retry. (${error.message})`,
      );
    }
    movedDirs.push({ ...item, backup });
  }
}

async function removeDir(dir) {
  let lastError = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      return true;
    } catch (error) {
      lastError = error;
      await sleep(200);
    }
  }
  console.error(`E2E cleanup: could not remove ${dir}: ${lastError?.message ?? lastError}`);
  return false;
}

async function restoreIsolatedDirs() {
  for (const item of [...movedDirs].reverse()) {
    const removed = await removeDir(item.original);
    if (!removed) {
      cleanupErrors += 1;
      console.error(
        `E2E cleanup: leaving previous ${item.label} backup at ${item.backup} because the test profile could not be removed.`,
      );
      continue;
    }
    let restored = false;
    let lastError = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        fs.renameSync(item.backup, item.original);
        restored = true;
        break;
      } catch (error) {
        lastError = error;
        await sleep(250);
      }
    }
    if (!restored) {
      cleanupErrors += 1;
      console.error(
        `E2E cleanup: could not restore previous ${item.label} from ${item.backup}: ${lastError?.message ?? lastError}`,
      );
    }
  }
  movedDirs.length = 0;
  for (const item of ISOLATED_DIRS) {
    if (preexistingDirs.includes(item.original)) {
      continue;
    }
    if (fs.existsSync(item.original)) {
      const removed = await removeDir(item.original);
      if (!removed) {
        cleanupErrors += 1;
      }
    }
  }
}

async function killApp() {
  const proc = appProc;
  appProc = null;
  if (!proc) {
    return;
  }
  if (proc.exitCode === null && proc.pid) {
    try {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "pipe" });
    } catch {
      // The app may already have exited.
    }
  }
  const deadline = Date.now() + 5000;
  while (proc.exitCode === null && Date.now() < deadline) {
    await sleep(100);
  }
}

function cleanup() {
  if (!cleanupPromise) {
    cleanupPromise = (async () => {
      if (quickCdp) {
        quickCdp.close();
        quickCdp = null;
      }
      if (stickyCdp) {
        stickyCdp.close();
        stickyCdp = null;
      }
      if (mainCdp) {
        mainCdp.close();
        mainCdp = null;
      }
      await killApp();
      await restoreIsolatedDirs();
      try {
        fs.rmSync(WORK_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch (error) {
        console.error(`E2E cleanup: could not remove ${WORK_DIR}: ${error?.message ?? error}`);
      }
    })().catch(async (error) => {
      cleanupErrors += 1;
      console.error(`E2E cleanup failed: ${error?.stack ?? error}`);
    });
  }
  return cleanupPromise;
}

async function launchApp() {
  assert(
    fs.existsSync(EXE),
    `StickyDev executable not found at ${EXE}. Run "npm run tauri build -- --no-bundle" first or set STICKYDEV_E2E_EXE.`,
  );
  console.log(`Launching ${EXE} with debugging port ${PORT}...`);
  appProc = spawn(EXE, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  appProc.stdout?.on("data", (chunk) => {
    appOutput = (appOutput + chunk.toString()).slice(-6000);
  });
  appProc.stderr?.on("data", (chunk) => {
    appOutput = (appOutput + chunk.toString()).slice(-6000);
  });
  appProc.once("error", (error) => {
    appSpawnError = error;
  });
  appProc.once("exit", (code, signal) => {
    appExit = { code, signal };
  });
  const target = await waitForTarget(PORT, () => true, "the main window", 45000);
  mainTargetId = target.id;
  mainCdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await waitFor(
    mainCdp,
    () =>
      !!document.querySelector('aside[aria-label="Projects sidebar"]') &&
      !!document.querySelector("[data-data-menu]"),
    [],
    "the StickyDev app shell",
    45000,
  );
}

async function verifySettingsUpdateStatus(cdp) {
  console.log("[1/11] Checking update status in Settings...");
  await clickAria(cdp, "Open settings");
  const status = await waitFor(
    cdp,
    (version) => {
      const heading = [...document.querySelectorAll("section h3")].find(
        (node) => node.textContent?.trim() === "Updates",
      );
      const section = heading?.closest("section");
      if (!section) {
        return false;
      }
      const text = (section.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text.includes(`Version ${version}`)) {
        return false;
      }
      const button = [...section.querySelectorAll("button")].find((node) =>
        (node.textContent ?? "").includes("Check for updates"),
      );
      if (!button) {
        return false;
      }
      return { text, disabled: button.disabled };
    },
    [APP_VERSION],
    "Settings updates section",
  );
  assert(
    status.text.includes("Updates are not configured in this build."),
    "Unconfigured build should say updates are not configured",
    status,
  );
  assert(status.disabled, "Check for updates should be disabled in an unconfigured build", status);
  await clickAria(cdp, "Close settings");
  await waitFor(cdp, () => !document.querySelector("dialog[open]"), [], "Settings dialog closed");
}

async function createAndEditProject(cdp) {
  console.log("[2/11] Creating and editing a project...");
  await clickText(cdp, "New project");
  await setField(cdp, "#new-project-name", PROJECT_INITIAL);
  await clickText(cdp, "Create", 'form[aria-label="Create project"]');
  const project = await waitFor(
    cdp,
    async (name) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return data.projects.find((item) => item.name === name) ?? false;
    },
    [PROJECT_INITIAL],
    `project "${PROJECT_INITIAL}" saved`,
  );
  await waitFor(
    cdp,
    (name) =>
      document.querySelector('section[aria-label="Notes"] h2')?.textContent?.trim() === name,
    [PROJECT_INITIAL],
    "new project selected",
  );
  await clickAria(cdp, `Project actions for ${PROJECT_INITIAL}`);
  await clickText(
    cdp,
    "Edit project",
    `[role="menu"][aria-label="Actions for ${PROJECT_INITIAL}"]`,
  );
  await setField(
    cdp,
    `form[aria-label="Edit ${PROJECT_INITIAL}"] input[id^="edit-project-name-"]`,
    PROJECT_FINAL,
  );
  await clickText(cdp, "Save", `form[aria-label="Edit ${PROJECT_INITIAL}"]`);
  await waitFor(
    cdp,
    async ({ id, name }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.projects.find((entry) => entry.id === id);
      return !!item && item.name === name;
    },
    [{ id: project.id, name: PROJECT_FINAL }],
    "project rename saved",
  );
  await waitFor(
    cdp,
    (name) =>
      document.querySelector('section[aria-label="Notes"] h2')?.textContent?.trim() === name,
    [PROJECT_FINAL],
    "renamed project shown",
  );
  return project.id;
}

async function createAndEditNote(cdp) {
  console.log("[3/11] Creating and editing a note...");
  await clickAria(cdp, "New note");
  const noteId = await waitFor(
    cdp,
    () => {
      const input = document.querySelector('input[id^="note-title-"]');
      if (!input) {
        return false;
      }
      const match = /^note-title-(\d+)$/.exec(input.id);
      return match ? Number(match[1]) : false;
    },
    [],
    "new note opened",
  );
  await setField(cdp, `#note-title-${noteId}`, NOTE_INITIAL);
  await blurField(cdp, `#note-title-${noteId}`);
  await waitFor(
    cdp,
    async ({ id, title }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === id);
      return !!note && note.title === title;
    },
    [{ id: noteId, title: NOTE_INITIAL }],
    "note title saved",
  );
  await setField(cdp, `#note-title-${noteId}`, NOTE_FINAL);
  await blurField(cdp, `#note-title-${noteId}`);
  await waitFor(
    cdp,
    async ({ id, title }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === id);
      return !!note && note.title === title;
    },
    [{ id: noteId, title: NOTE_FINAL }],
    "note title edit saved",
  );
  await waitFor(
    cdp,
    (title) =>
      [...document.querySelectorAll('section[aria-label="Notes"] article h3')].some(
        (node) => node.textContent?.trim() === title,
      ),
    [NOTE_FINAL],
    "edited note title shown in note list",
  );
  const contentSection = 'section[aria-labelledby="note-content-heading"]';
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      const toolbar = document.querySelector(
        'section[aria-labelledby="note-content-heading"] [role="toolbar"][aria-label="Note content formatting"]',
      );
      const style = document.querySelector("#note-content-body-style");
      return (
        editor instanceof HTMLElement &&
        editor.isContentEditable &&
        editor.querySelector("[data-placeholder]") !== null &&
        toolbar instanceof HTMLElement &&
        style instanceof HTMLSelectElement &&
        style.value === "paragraph"
      );
    },
    [],
    "rich-text note editor ready with formatting controls",
  );
  await focusEditor(cdp);
  await insertText(cdp, "https://example.com/auto ");
  await waitFor(
    cdp,
    () => !!document.querySelector('#note-content-body a[href="https://example.com/auto"]'),
    [],
    "typed URL auto-links in note editor",
  );
  await selectAllEditorText(cdp);
  await pressKey(cdp, "Backspace", "Backspace", 8);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      return (
        editor instanceof HTMLElement &&
        (editor.textContent ?? "").trim() === "" &&
        editor.querySelector("a") === null
      );
    },
    [],
    "auto-link test cleared from note editor",
  );
  const contextMenuPrevented = await page(cdp, () => {
    const target = document.querySelector("#note-content-body") ?? document.body;
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      view: window,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert(contextMenuPrevented, "The webview context menu should be disabled.");
  await focusEditor(cdp);
  await insertText(cdp, "Messy pasted line");
  await waitFor(
    cdp,
    () =>
      (document.querySelector("#note-content-body")?.textContent ?? "").includes(
        "Messy pasted line",
      ),
    [],
    "pasted-style text typed in editor",
  );
  await selectAllEditorText(cdp);
  await waitFor(
    cdp,
    () => (window.getSelection()?.toString() ?? "").includes("Messy pasted line"),
    [],
    "pasted-style text selected",
  );
  await pressKey(cdp, "2", "Digit2", 50, 3);
  await waitFor(
    cdp,
    () =>
      document.querySelector("#note-content-body h2")?.textContent?.trim() === "Messy pasted line",
    [],
    "heading style applied before clearing formatting",
  );
  for (const label of ["Bold", "Italic"]) {
    await clickAria(cdp, label, contentSection);
    await waitFor(
      cdp,
      (buttonLabel) => {
        const button = [
          ...document.querySelectorAll(
            "section[aria-labelledby='note-content-heading'] button[aria-label]",
          ),
        ].find((node) => node.getAttribute("aria-label") === buttonLabel);
        return button?.getAttribute("aria-pressed") === "true";
      },
      [label],
      `note content toolbar toggles ${label.toLowerCase()} before clearing`,
    );
  }
  await clickAria(cdp, "Clear formatting", contentSection);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      const style = document.querySelector("#note-content-body-style");
      if (!(editor instanceof HTMLElement) || !(style instanceof HTMLSelectElement)) {
        return false;
      }
      return (
        !editor.querySelector("h2") &&
        !editor.querySelector("strong, em") &&
        style.value === "paragraph" &&
        [...editor.querySelectorAll("p")].some(
          (paragraph) => (paragraph.textContent ?? "").trim() === "Messy pasted line",
        ) &&
        document.activeElement === editor
      );
    },
    [],
    "clear formatting resets pasted-style text to a plain paragraph",
  );
  await selectAllEditorText(cdp);
  await pressKey(cdp, "Backspace", "Backspace", 8);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      return (
        editor instanceof HTMLElement &&
        (editor.textContent ?? "").trim() === "" &&
        editor.querySelector("h2") === null
      );
    },
    [],
    "cleared formatting test removed from note editor",
  );
  await clickAria(cdp, "Insert symbol", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector(
        'section[aria-labelledby="note-content-heading"] [role="group"][aria-label="Insert a symbol"]',
      ),
    [],
    "note content symbol picker opens",
  );
  await page(cdp, () => {
    const panel = document.querySelector(
      'section[aria-labelledby="note-content-heading"] [role="group"][aria-label="Insert a symbol"]',
    );
    panel?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await waitFor(
    cdp,
    () =>
      !document.querySelector(
        'section[aria-labelledby="note-content-heading"] [role="group"][aria-label="Insert a symbol"]',
      ) && document.activeElement?.getAttribute("aria-label") === "Insert symbol",
    [],
    "note content symbol picker closes on Escape and returns focus",
  );
  await focusEditor(cdp);
  await insertText(cdp, "Release notes");
  await waitFor(
    cdp,
    () =>
      (document.querySelector("#note-content-body")?.textContent ?? "").trim() === "Release notes",
    [],
    "note content text typed in editor",
  );
  for (const expected of ["1", "2"]) {
    await waitFor(
      cdp,
      () => {
        const style = document.querySelector("#note-content-body-style");
        if (!(style instanceof HTMLSelectElement)) {
          return false;
        }
        style.focus();
        return document.activeElement === style;
      },
      [],
      "note content heading style select focused",
    );
    await pressKey(cdp, "ArrowDown", "ArrowDown", 40);
    await waitFor(
      cdp,
      (value) => {
        const style = document.querySelector("#note-content-body-style");
        return style instanceof HTMLSelectElement && style.value === value;
      },
      [expected],
      `note content heading ${expected} style selected`,
    );
  }
  await waitFor(
    cdp,
    () => document.querySelector("#note-content-body h2")?.textContent?.trim() === "Release notes",
    [],
    "note content heading typed in editor without markdown syntax",
  );
  await selectLineInElement(cdp, "#note-content-body h2");
  await waitFor(
    cdp,
    () =>
      (window.getSelection()?.toString() ?? "").includes("Release notes") &&
      document.activeElement?.id === "note-content-body",
    [],
    "note content heading text selected",
  );
  await sleep(150);
  for (const label of ["Bold", "Italic", "Underline", "Strikethrough"]) {
    await clickAria(cdp, label, contentSection);
    await waitFor(
      cdp,
      (buttonLabel) => {
        const button = [
          ...document.querySelectorAll(
            "section[aria-labelledby='note-content-heading'] button[aria-label]",
          ),
        ].find((node) => node.getAttribute("aria-label") === buttonLabel);
        return button?.getAttribute("aria-pressed") === "true";
      },
      [label],
      `note content toolbar toggles ${label.toLowerCase()}`,
    );
  }
  await waitFor(
    cdp,
    () => {
      const heading = document.querySelector("#note-content-body h2");
      return (
        !!heading &&
        !!heading.querySelector("strong") &&
        !!heading.querySelector("em") &&
        !!heading.querySelector("u") &&
        !!heading.querySelector("s")
      );
    },
    [],
    "note content inline formatting applied to heading",
  );
  await pressKey(cdp, "End", "End", 35);
  await waitFor(
    cdp,
    () => window.getSelection()?.isCollapsed === true,
    [],
    "heading selection collapsed at end",
  );
  await pressKey(cdp, "Enter", "Enter", 13);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      return !!editor && editor.children.length >= 3 && editor.lastElementChild?.tagName === "P";
    },
    [],
    "new paragraph after heading",
  );
  await clickAria(cdp, "Insert symbol", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector(
        'section[aria-labelledby="note-content-heading"] [aria-label="Insert check mark"]',
      ),
    [],
    "note content symbol picker reopens",
  );
  await clickAria(cdp, "Insert check mark", contentSection);
  await waitFor(
    cdp,
    () =>
      (document.querySelector("#note-content-body")?.textContent ?? "").includes("✓") &&
      document.activeElement?.id === "note-content-body",
    [],
    "note content symbol inserted with focus returned",
  );
  await insertText(cdp, " Ready");
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      return (
        !!editor &&
        [...editor.querySelectorAll("p")].some(
          (paragraph) => (paragraph.textContent ?? "").trim() === "✓ Ready",
        ) &&
        document.activeElement === editor
      );
    },
    [],
    "note content text typed after symbol",
  );
  await pressKey(cdp, "Enter", "Enter", 13);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      return !!editor && editor.children.length >= 4 && editor.lastElementChild?.tagName === "P";
    },
    [],
    "paragraph before bullet list",
  );
  await clickAria(cdp, "Bullet list", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector("#note-content-body ul") &&
      document.activeElement?.id === "note-content-body",
    [],
    "bullet list applied from toolbar",
  );
  await insertText(cdp, "Check the table");
  await waitFor(
    cdp,
    () => {
      const first = document.querySelector("#note-content-body ul li");
      return (first?.textContent ?? "").trim() === "Check the table";
    },
    [],
    "first bullet list item typed",
  );
  await pressKey(cdp, "Enter", "Enter", 13);
  await insertText(cdp, "Docs: ");
  await waitFor(
    cdp,
    () => {
      const items = document.querySelectorAll("#note-content-body ul li");
      return items.length === 2 && (items[1].textContent ?? "").trim() === "Docs:";
    },
    [],
    "second bullet list item typed",
  );
  await clickAria(cdp, "Insert link", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector('dialog[open] input[name="link-text"]') &&
      !!document.querySelector('dialog[open] input[name="link-url"]'),
    [],
    "note content link dialog opens",
  );
  await clickText(cdp, "Insert link", "dialog[open]");
  await waitFor(
    cdp,
    () =>
      document
        .querySelector('dialog[open] [role="alert"]')
        ?.textContent?.includes("Enter the text to display for this link.") === true,
    [],
    "note content link dialog validates empty text",
  );
  await setField(cdp, 'dialog[open] input[name="link-text"]', "Example docs");
  await clickText(cdp, "Insert link", "dialog[open]");
  await waitFor(
    cdp,
    () =>
      document
        .querySelector('dialog[open] [role="alert"]')
        ?.textContent?.includes("Enter a link address.") === true,
    [],
    "note content link dialog validates empty address",
  );
  await setField(cdp, 'dialog[open] input[name="link-url"]', "javascript:alert(1)");
  await clickText(cdp, "Insert link", "dialog[open]");
  await waitFor(
    cdp,
    () =>
      document
        .querySelector('dialog[open] [role="alert"]')
        ?.textContent?.includes("Enter an http, https, or mailto link address.") === true,
    [],
    "note content link dialog blocks unsafe address",
  );
  await setField(cdp, 'dialog[open] input[name="link-url"]', "example.com/note");
  await clickText(cdp, "Insert link", "dialog[open]");
  await waitFor(cdp, () => !document.querySelector("dialog[open]"), [], "link dialog closed");
  await waitFor(
    cdp,
    () => {
      const links = document.querySelectorAll("#note-content-body ul li a");
      const anchor = [...links].find(
        (node) => node.getAttribute("href") === "https://example.com/note",
      );
      return (
        !!anchor &&
        anchor.textContent?.trim() === "Example docs" &&
        anchor.getAttribute("target") === "_blank" &&
        anchor.getAttribute("rel") === "noopener noreferrer"
      );
    },
    [],
    "note content link inserted into list item with safe attributes",
  );
  await waitFor(
    cdp,
    () => document.activeElement?.id === "note-content-body",
    [],
    "focus returned to editor after inserting link",
  );
  await clickAria(cdp, "Increase indent", contentSection);
  await waitFor(
    cdp,
    () => !!document.querySelector("#note-content-body ul ul li"),
    [],
    "list item indented from toolbar",
  );
  await clickAria(cdp, "Decrease indent", contentSection);
  await waitFor(
    cdp,
    () => {
      const nested = document.querySelector("#note-content-body ul ul");
      const items = document.querySelectorAll("#note-content-body ul > li");
      return !nested && items.length === 2;
    },
    [],
    "list item outdented from toolbar",
  );
  await pressKey(cdp, "End", "End", 35);
  await pressKey(cdp, "Enter", "Enter", 13);
  await waitFor(
    cdp,
    () => document.querySelectorAll("#note-content-body ul li").length === 3,
    [],
    "list continues on Enter",
  );
  await pressKey(cdp, "Enter", "Enter", 13);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      const anchor = window.getSelection()?.anchorNode;
      const anchorElement = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
      return (
        !!editor &&
        document.querySelectorAll("#note-content-body ul li").length === 2 &&
        !!anchorElement &&
        editor.contains(anchorElement) &&
        !anchorElement.closest("ul")
      );
    },
    [],
    "Enter on empty item exits the list",
  );
  await clickAria(cdp, "Checklist", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector("#note-content-body ul[data-type='taskList'] > li") &&
      document.activeElement?.id === "note-content-body",
    [],
    "checklist applied from toolbar",
  );
  await insertText(cdp, "Verify backup");
  await waitFor(
    cdp,
    () => {
      const item = document.querySelector("#note-content-body ul[data-type='taskList'] > li");
      return (
        item?.getAttribute("data-checked") === "false" &&
        (item.querySelector("div p")?.textContent ?? "").trim() === "Verify backup"
      );
    },
    [],
    "first checklist item typed",
  );
  await pressKey(cdp, "Enter", "Enter", 13);
  await insertText(cdp, "Notify team");
  await waitFor(
    cdp,
    () => {
      const items = document.querySelectorAll("#note-content-body ul[data-type='taskList'] > li");
      return (
        items.length === 2 &&
        (items[1].querySelector("div p")?.textContent ?? "").trim() === "Notify team"
      );
    },
    [],
    "second checklist item typed",
  );
  await pressKey(cdp, "Enter", "Enter", 13);
  await pressKey(cdp, "Enter", "Enter", 13);
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      const anchor = window.getSelection()?.anchorNode;
      const anchorElement = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
      return (
        !!editor &&
        document.querySelectorAll("#note-content-body ul[data-type='taskList'] > li").length ===
          2 &&
        !!anchorElement &&
        editor.contains(anchorElement) &&
        !anchorElement.closest("ul")
      );
    },
    [],
    "Enter on empty checklist item exits the checklist",
  );
  await clickSelectorWithMouse(
    cdp,
    "#note-content-body ul[data-type='taskList'] > li input[type='checkbox']",
  );
  await waitFor(
    cdp,
    () =>
      document
        .querySelector("#note-content-body ul[data-type='taskList'] > li")
        ?.getAttribute("data-checked") === "true",
    [],
    "checklist item toggled in editor",
  );
  await waitFor(
    cdp,
    () => !!document.querySelector('section[aria-labelledby="todos-heading"]'),
    [],
    "existing Todos section stays separate from note content checklist",
  );
  await clickAria(cdp, "Insert table", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector(
        'section[aria-labelledby="note-content-heading"] form[role="group"][aria-label="Insert table"]',
      ),
    [],
    "note content insert table panel opens",
  );
  await page(cdp, () => {
    const panel = document.querySelector(
      'section[aria-labelledby="note-content-heading"] form[role="group"][aria-label="Insert table"]',
    );
    panel?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await waitFor(
    cdp,
    () =>
      !document.querySelector(
        'section[aria-labelledby="note-content-heading"] form[role="group"][aria-label="Insert table"]',
      ) && document.activeElement?.getAttribute("aria-label") === "Insert table",
    [],
    "insert table panel closes on Escape and returns focus",
  );
  await clickAria(cdp, "Insert table", contentSection);
  await waitFor(
    cdp,
    () =>
      !!document.querySelector(
        'section[aria-labelledby="note-content-heading"] form[role="group"][aria-label="Insert table"]',
      ),
    [],
    "insert table panel reopens",
  );
  await setField(cdp, "#note-content-body-table-rows", "2");
  await setField(cdp, "#note-content-body-table-cols", "2");
  await clickText(
    cdp,
    "Insert table",
    'section[aria-labelledby="note-content-heading"] form[role="group"][aria-label="Insert table"]',
  );
  await waitFor(
    cdp,
    () => {
      const table = document.querySelector("#note-content-body table");
      return (
        !!table &&
        table.querySelectorAll("tr").length === 2 &&
        table.querySelectorAll("th").length === 2 &&
        table.querySelectorAll("td").length === 2
      );
    },
    [],
    "table inserted with header row",
  );
  await waitFor(
    cdp,
    () => !!document.querySelector('[role="group"][aria-label="Table actions"]'),
    [],
    "contextual table actions shown",
  );
  await waitFor(
    cdp,
    () => {
      const group = document.querySelector('[role="group"][aria-label="Table actions"]');
      if (!group) {
        return false;
      }
      const expected = [
        ["Add row below", "add_row_below"],
        ["Add column right", "add_column_right"],
        ["Delete row", "table_rows"],
        ["Delete column", "view_column"],
        ["Merge column", "combine_columns"],
        ["Merge cells", "cell_merge"],
        ["Split cell", "vertical_split"],
        ["Header column", "view_week"],
        ["Delete table", "delete"],
      ];
      const split = [...group.querySelectorAll("button")].find(
        (node) => node.getAttribute("aria-label") === "Split cell",
      );
      return (
        expected.every(([name, icon]) => {
          const button = [...group.querySelectorAll("button")].find(
            (node) => node.getAttribute("aria-label") === name,
          );
          return (
            !!button &&
            !!button.getAttribute("title") &&
            button.textContent?.trim() === icon &&
            !!button.querySelector('[aria-hidden="true"]')
          );
        }) && !!split?.disabled
      );
    },
    [],
    "contextual table actions render icon-only controls",
  );
  await sleep(650);
  await clickAria(cdp, "Add row below", '[role="group"][aria-label="Table actions"]');
  await waitFor(
    cdp,
    () => document.querySelectorAll("#note-content-body table tr").length === 3,
    [],
    "table row added from contextual actions",
  );
  await clickAria(cdp, "Undo", contentSection);
  await waitFor(
    cdp,
    () => document.querySelectorAll("#note-content-body table tr").length === 2,
    [],
    "added table row reverted with Undo",
  );
  await clickSelectorWithMouse(cdp, "#note-content-body table tr:nth-child(1) th:nth-child(1)");
  await waitFor(
    cdp,
    () => document.activeElement?.id === "note-content-body",
    [],
    "first table cell focused",
  );
  await insertText(cdp, "Step");
  await waitFor(
    cdp,
    () => document.querySelector("#note-content-body th")?.textContent?.trim() === "Step",
    [],
    "table header cell typed",
  );
  await pressKey(cdp, "Tab", "Tab", 9);
  await insertText(cdp, "Owner");
  await waitFor(
    cdp,
    () => document.querySelectorAll("#note-content-body th")[1]?.textContent?.trim() === "Owner",
    [],
    "second table header cell typed",
  );
  await pressKey(cdp, "Tab", "Tab", 9);
  await insertText(cdp, "Ship");
  await waitFor(
    cdp,
    () => document.querySelector("#note-content-body td")?.textContent?.trim() === "Ship",
    [],
    "first table body cell typed",
  );
  await pressKey(cdp, "Tab", "Tab", 9);
  await insertText(cdp, "Priya");
  await waitFor(
    cdp,
    () => document.querySelectorAll("#note-content-body td")[1]?.textContent?.trim() === "Priya",
    [],
    "second table body cell typed",
  );
  await clickSelectorWithMouse(cdp, "#note-content-body table tr:nth-child(1) th:nth-child(1)");
  await waitFor(
    cdp,
    () => document.activeElement?.id === "note-content-body",
    [],
    "first table cell focused for header column toggle",
  );
  await clickAria(cdp, "Header column", '[role="group"][aria-label="Table actions"]');
  await waitFor(
    cdp,
    () => {
      const table = document.querySelector("#note-content-body table");
      const button = document.querySelector(
        '[role="group"][aria-label="Table actions"] button[aria-label="Header column"]',
      );
      return (
        !!table &&
        table.querySelectorAll("th").length === 3 &&
        table.querySelectorAll("td").length === 1 &&
        button?.getAttribute("aria-pressed") === "true"
      );
    },
    [],
    "first table column converted to header cells",
  );
  await clickAria(cdp, "Header column", '[role="group"][aria-label="Table actions"]');
  await waitFor(
    cdp,
    () => {
      const table = document.querySelector("#note-content-body table");
      const button = document.querySelector(
        '[role="group"][aria-label="Table actions"] button[aria-label="Header column"]',
      );
      return (
        !!table &&
        table.querySelectorAll("th").length === 2 &&
        table.querySelectorAll("td").length === 2 &&
        button?.getAttribute("aria-pressed") === "false"
      );
    },
    [],
    "header column toggled back to body cells",
  );
  const mergePoints = await page(cdp, () => {
    const cells = [...document.querySelectorAll("#note-content-body table tr:nth-child(2) td")];
    if (cells.length !== 2) {
      return null;
    }
    cells[0].scrollIntoView({ block: "center" });
    const first = cells[0].getBoundingClientRect();
    const second = cells[1].getBoundingClientRect();
    return {
      from: { x: first.left + first.width / 2, y: first.top + first.height / 2 },
      to: { x: second.left + second.width / 2, y: second.top + second.height / 2 },
    };
  });
  assert(mergePoints, "Could not locate table body cells for range selection.");
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: mergePoints.from.x,
    y: mergePoints.from.y,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: mergePoints.from.x,
    y: mergePoints.from.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await sleep(100);
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: (mergePoints.from.x + mergePoints.to.x) / 2,
    y: mergePoints.from.y,
    button: "left",
    buttons: 1,
  });
  await sleep(100);
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: mergePoints.to.x,
    y: mergePoints.to.y,
    button: "left",
    buttons: 1,
  });
  await sleep(100);
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: mergePoints.to.x,
    y: mergePoints.to.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await waitFor(
    cdp,
    () => {
      const selected = [...document.querySelectorAll("#note-content-body .selectedCell")];
      if (selected.length < 2) {
        return false;
      }
      const highlight = getComputedStyle(selected[0], "::after");
      return (
        highlight.borderTopWidth !== "0px" &&
        highlight.borderTopStyle === "solid" &&
        highlight.backgroundColor !== "rgba(0, 0, 0, 0)" &&
        highlight.backgroundColor !== "transparent"
      );
    },
    [],
    "dragging across table cells selects a range with a visible highlight",
  );
  await waitFor(
    cdp,
    () => {
      const button = document.querySelector(
        '[role="group"][aria-label="Table actions"] button[aria-label="Merge cells"]',
      );
      return button instanceof HTMLButtonElement && !button.disabled;
    },
    [],
    "Merge cells enabled for the selected range",
  );
  await clickAria(cdp, "Merge cells", '[role="group"][aria-label="Table actions"]');
  await waitFor(
    cdp,
    () => {
      const table = document.querySelector("#note-content-body table");
      return (
        !!table &&
        table.querySelectorAll("tr").length === 2 &&
        table.querySelectorAll("td[colspan='2']").length === 1
      );
    },
    [],
    "selected table cells merged from contextual action",
  );
  await clickAria(cdp, "Undo", contentSection);
  await waitFor(
    cdp,
    () => {
      const table = document.querySelector("#note-content-body table");
      if (!table) {
        return false;
      }
      const cells = [...table.querySelectorAll("th, td")].map((cell) =>
        (cell.textContent ?? "").trim(),
      );
      return (
        table.querySelectorAll("td").length === 2 &&
        JSON.stringify(cells) === JSON.stringify(["Step", "Owner", "Ship", "Priya"])
      );
    },
    [],
    "merged table cells restored with Undo",
  );
  await clickSelectorWithMouse(cdp, "#note-content-body table tr:nth-child(1) th:nth-child(1)");
  await waitFor(
    cdp,
    () => document.activeElement?.id === "note-content-body",
    [],
    "first table cell focused for column resize",
  );
  const resizePoint = await page(cdp, () => {
    const cell = document.querySelector("#note-content-body table tr:nth-child(1) th:nth-child(1)");
    if (!(cell instanceof HTMLElement)) {
      return null;
    }
    cell.scrollIntoView({ block: "center" });
    const rect = cell.getBoundingClientRect();
    return { x: rect.right - 2, y: rect.top + rect.height / 2 };
  });
  assert(resizePoint, "Could not locate the table column edge for resizing.");
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: resizePoint.x,
    y: resizePoint.y,
  });
  await waitFor(
    cdp,
    () => !!document.querySelector("#note-content-body .column-resize-handle"),
    [],
    "table column resize handle shown near cell edge",
  );
  const handlePoint = await page(cdp, () => {
    const handle = document.querySelector("#note-content-body .column-resize-handle");
    if (!(handle instanceof HTMLElement)) {
      return null;
    }
    const rect = handle.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  assert(handlePoint, "Could not locate the table column resize handle.");
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: handlePoint.x,
    y: handlePoint.y,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: handlePoint.x,
    y: handlePoint.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: handlePoint.x + 96,
    y: handlePoint.y,
    button: "left",
    buttons: 1,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: handlePoint.x + 96,
    y: handlePoint.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await waitFor(
    cdp,
    () => !!document.querySelector("#note-content-body .column-resize-dragging") === false,
    [],
    "table column resize drag finished",
  );
  await blurField(cdp, "#note-content-body");
  const savedBody = await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === id);
      return note && note.bodyHtml.includes("<table") ? note.bodyHtml : false;
    },
    [noteId],
    "note content saved as HTML",
  );
  const structure = await page(
    cdp,
    (body) => {
      const root = document.createElement("div");
      root.innerHTML = body;
      const heading = root.querySelector("h2");
      const listItems = [...root.querySelectorAll('ul:not([data-type="taskList"]) > li')].map(
        (item) => {
          const anchor = item.querySelector("a");
          return {
            text: (item.textContent ?? "").replace(/\s+/g, " ").trim(),
            href: anchor?.getAttribute("href") ?? "",
            target: anchor?.getAttribute("target") ?? "",
            rel: anchor?.getAttribute("rel") ?? "",
          };
        },
      );
      const checklistItems = [
        ...root.querySelectorAll('ul[data-type="taskList"] li[data-type="taskItem"]'),
      ].map((item) => ({
        text: (item.textContent ?? "").replace(/\s+/g, " ").trim(),
        checked: item.getAttribute("data-checked") ?? "",
        hasCheckbox: !!item.querySelector('label input[type="checkbox"]'),
      }));
      return {
        headingText: (heading?.textContent ?? "").trim(),
        marks: {
          bold: !!heading?.querySelector("strong"),
          italic: !!heading?.querySelector("em"),
          underline: !!heading?.querySelector("u"),
          strike: !!heading?.querySelector("s"),
        },
        hasReadySymbol: [...root.querySelectorAll("p")].some(
          (paragraph) => (paragraph.textContent ?? "").trim() === "✓ Ready",
        ),
        listItems,
        checklistItems,
        tableRows: root.querySelectorAll("table tr").length,
        tableCells: [...root.querySelectorAll("table th, table td")].map((cell) =>
          (cell.textContent ?? "").trim(),
        ),
        tableColwidths: [...root.querySelectorAll("table th, table td")].map(
          (cell) => cell.getAttribute("colwidth") ?? "",
        ),
        tableCols: [...root.querySelectorAll("table colgroup > col")].map((col) => ({
          style: col.getAttribute("style") ?? "",
          width: col.getAttribute("width") ?? "",
        })),
        hasMarkdownSyntax: body.includes("## Release notes") || body.includes("| Step |"),
      };
    },
    savedBody,
  );
  assert(
    structure.headingText === "Release notes" &&
      structure.marks.bold &&
      structure.marks.italic &&
      structure.marks.underline &&
      structure.marks.strike &&
      structure.hasReadySymbol &&
      structure.tableRows === 2 &&
      JSON.stringify(structure.tableCells) === JSON.stringify(["Step", "Owner", "Ship", "Priya"]) &&
      structure.tableColwidths.some((value) => /^\d+/.test(value)) &&
      structure.tableCols.length === 2 &&
      structure.tableCols.some(
        (col) => /width:\s*\d+px/.test(col.style) || /^\d+$/.test(col.width),
      ) &&
      !structure.hasMarkdownSyntax,
    "Saved note HTML is missing expected WYSIWYG structure.",
    structure,
  );
  assert(
    structure.listItems.length === 2 &&
      structure.listItems[0].text === "Check the table" &&
      structure.listItems[1].text === "Docs: Example docs" &&
      structure.listItems[1].href === "https://example.com/note" &&
      structure.listItems[1].target === "_blank" &&
      structure.listItems[1].rel === "noopener noreferrer",
    "Saved note list content is missing expected items or link attributes.",
    structure.listItems,
  );
  assert(
    structure.checklistItems.length === 2 &&
      structure.checklistItems[0].text === "Verify backup" &&
      structure.checklistItems[0].checked === "true" &&
      structure.checklistItems[0].hasCheckbox &&
      structure.checklistItems[1].text === "Notify team" &&
      structure.checklistItems[1].checked === "false" &&
      structure.checklistItems[1].hasCheckbox,
    "Saved note checklist content is missing expected items or checked state.",
    structure.checklistItems,
  );
  await waitFor(
    cdp,
    () => {
      const body = document.querySelector("#note-content-body");
      return (
        !!body &&
        !!body.querySelector("h2") &&
        !!body.querySelector("ul a") &&
        !!body.querySelector("table") &&
        (body.textContent ?? "").includes("✓ Ready")
      );
    },
    [],
    "WYSIWYG editor keeps heading, list link, table, and symbol visible after save",
  );
  await waitFor(
    cdp,
    (title) => {
      const card = [...document.querySelectorAll('section[aria-label="Notes"] article')].find(
        (node) => node.textContent?.includes(title),
      );
      const text = card?.textContent ?? "";
      return text.includes("Release notes") && text.includes("Note");
    },
    [NOTE_FINAL],
    "note card previews note content with a Note badge",
  );
  await waitFor(
    cdp,
    (title) => {
      const button = [...document.querySelectorAll("button[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === `Pin ${title}`,
      );
      const icon = button?.querySelector(".material-symbols-outlined");
      const fillFontLoaded = performance
        .getEntriesByType("resource")
        .some((entry) => entry.name.includes("material-symbols-outlined-latin-fill-normal"));
      return !!button && fillFontLoaded && /FILL["']?\s*0/.test(icon?.getAttribute("style") ?? "");
    },
    [NOTE_FINAL],
    "unpinned note card shows an outlined pin icon with the FILL-capable icon font loaded",
  );
  await clickAria(cdp, `Pin ${NOTE_FINAL}`, 'section[aria-label="Notes"]');
  await waitFor(
    cdp,
    async (title) => {
      const button = [...document.querySelectorAll("button[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === `Unpin ${title}`,
      );
      const icon = button?.querySelector(".material-symbols-outlined");
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.title === title);
      return (
        !!button && /FILL["']?\s*1/.test(icon?.getAttribute("style") ?? "") && note?.pinned === true
      );
    },
    [NOTE_FINAL],
    "pinned note card shows a filled pin icon and saves pinned state",
  );
  await clickAria(cdp, `Unpin ${NOTE_FINAL}`, 'section[aria-label="Notes"]');
  await waitFor(
    cdp,
    async (title) => {
      const button = [...document.querySelectorAll("button[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === `Pin ${title}`,
      );
      const icon = button?.querySelector(".material-symbols-outlined");
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.title === title);
      return (
        !!button &&
        /FILL["']?\s*0/.test(icon?.getAttribute("style") ?? "") &&
        note?.pinned === false
      );
    },
    [NOTE_FINAL],
    "unpinned note card returns to an outlined pin icon",
  );
  await setField(cdp, '[id^="note-search-"]', "Ship");
  await waitFor(
    cdp,
    (title) =>
      [...document.querySelectorAll('section[aria-label="Notes"] article')].some((node) =>
        node.textContent?.includes(title),
      ),
    [NOTE_FINAL],
    "project search finds the note by note content",
  );
  await setField(cdp, '[id^="note-search-"]', "");
  await clickAria(cdp, "Open quick search");
  await waitFor(
    cdp,
    () => document.activeElement?.id === "quick-search-input",
    [],
    "quick search input focused",
  );
  await setField(cdp, "#quick-search-input", "Ship");
  await waitFor(
    cdp,
    () =>
      [...document.querySelectorAll('#quick-search-results [role="option"]')].some((option) => {
        const text = option.textContent ?? "";
        return text.includes("Matched note content") && text.includes("Ship");
      }),
    [],
    "quick search matches note content with an excerpt",
  );
  await clickAria(cdp, "Close quick search");
  await waitFor(
    cdp,
    () => !document.querySelector("#quick-search-input"),
    [],
    "quick search closed",
  );
  return { id: noteId, body: savedBody };
}

async function verifyItemTabs(cdp) {
  console.log("[3b/11] Verifying compact item tabs...");
  await waitFor(
    cdp,
    () => {
      const tablist = document.querySelector('[role="tablist"][aria-label="Note items"]');
      const tabs = tablist ? [...tablist.querySelectorAll('[role="tab"]')] : [];
      const todos = document.querySelector("#note-panel-todos");
      const code = document.querySelector("#note-panel-code");
      return (
        tabs.length === 4 &&
        tabs[0]?.getAttribute("aria-selected") === "true" &&
        tabs[1]?.getAttribute("aria-selected") === "false" &&
        !!todos &&
        !todos.hasAttribute("hidden") &&
        !!code &&
        code.hasAttribute("hidden")
      );
    },
    [],
    "note item tabs render with Todos active by default",
  );
  await clickSelector(cdp, "#note-tab-code");
  await waitFor(
    cdp,
    () => {
      const codeTab = document.querySelector("#note-tab-code");
      const todos = document.querySelector("#note-panel-todos");
      const code = document.querySelector("#note-panel-code");
      return (
        codeTab?.getAttribute("aria-selected") === "true" &&
        !!todos &&
        todos.hasAttribute("hidden") &&
        !!code &&
        !code.hasAttribute("hidden")
      );
    },
    [],
    "Code tab activates and hides the Todos panel",
  );
  await page(cdp, () => {
    const tab = document.querySelector("#note-tab-code");
    if (tab instanceof HTMLElement) {
      tab.focus();
    }
  });
  await pressKey(cdp, "ArrowRight", "ArrowRight", 39);
  await waitFor(
    cdp,
    () =>
      document.querySelector("#note-tab-attachments")?.getAttribute("aria-selected") === "true" &&
      document.activeElement?.id === "note-tab-attachments",
    [],
    "ArrowRight moves tab selection to Files",
  );
  await pressKey(cdp, "End", "End", 35);
  await waitFor(
    cdp,
    () =>
      document.querySelector("#note-tab-commands")?.getAttribute("aria-selected") === "true" &&
      document.activeElement?.id === "note-tab-commands",
    [],
    "End moves tab selection to Commands",
  );
  await pressKey(cdp, "Home", "Home", 36);
  await waitFor(
    cdp,
    () =>
      document.querySelector("#note-tab-todos")?.getAttribute("aria-selected") === "true" &&
      document.activeElement?.id === "note-tab-todos" &&
      !document.querySelector("#note-panel-todos")?.hasAttribute("hidden"),
    [],
    "Home moves tab selection back to Todos",
  );
}

async function createAndEditTodo(cdp, noteId) {
  console.log("[4/11] Adding and editing a todo with links...");
  await clickText(cdp, "Add todo", 'section[aria-labelledby="todos-heading"]');
  await setField(cdp, "#new-todo-title", TODO_INITIAL);
  await setField(cdp, "#new-todo-body", LINK_BODY);
  await clickText(cdp, "Save todo", 'form[aria-label="Add todo"]');
  const todo = await waitFor(
    cdp,
    async ({ noteId, title }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return data.todos.find((item) => item.noteId === noteId && item.title === title) ?? false;
    },
    [{ noteId, title: TODO_INITIAL }],
    "todo saved",
  );
  await waitForText(cdp, TODO_INITIAL, 'section[aria-labelledby="todos-heading"]');
  await clickAria(cdp, `Edit todo: ${TODO_INITIAL}`);
  await setField(cdp, `#edit-todo-title-${todo.id}`, TODO_FINAL);
  await setField(cdp, `#edit-todo-body-${todo.id}`, EDITED_LINK_BODY);
  await clickText(cdp, "Save changes", `form[aria-label="Edit todo: ${TODO_INITIAL}"]`);
  await waitFor(
    cdp,
    async ({ id, title, body }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.todos.find((entry) => entry.id === id);
      return !!item && item.title === title && item.bodyMarkdown === body;
    },
    [{ id: todo.id, title: TODO_FINAL, body: EDITED_LINK_BODY }],
    "todo edit saved",
  );
  await waitForText(cdp, TODO_FINAL, 'section[aria-labelledby="todos-heading"]');
  return todo.id;
}

async function verifyLinkBlocking(cdp) {
  console.log("[5/11] Verifying link rendering and blocking...");
  const rendered = await waitFor(
    cdp,
    () => {
      const body = document.querySelector(
        'section[aria-labelledby="todos-heading"] .markdown-body',
      );
      if (!body) {
        return false;
      }
      const anchors = [...body.querySelectorAll("a")];
      const allowed = anchors.find(
        (anchor) => anchor.getAttribute("href") === "https://example.com/e2e",
      );
      if (!allowed) {
        return false;
      }
      return {
        hrefs: anchors.map((anchor) => anchor.getAttribute("href")),
        allowedRel: allowed.getAttribute("rel"),
        spanTexts: [...body.querySelectorAll("span")]
          .map((span) => (span.textContent ?? "").trim())
          .filter(Boolean),
      };
    },
    [],
    "rendered markdown links",
  );
  assert(
    rendered.hrefs.length === 1 && rendered.hrefs[0] === ALLOWED_LINK,
    "Only the allowed markdown link may render as an anchor",
    rendered,
  );
  assert(
    rendered.allowedRel === "noopener noreferrer",
    'Allowed markdown link is missing rel="noopener noreferrer"',
    rendered,
  );
  for (const blockedText of ["blocked ftp", "blocked relative"]) {
    assert(
      rendered.spanTexts.includes(blockedText),
      `Blocked markdown link "${blockedText}" should render as an inert span`,
      rendered,
    );
  }

  const backendBlocked = await page(
    cdp,
    async (blockedMessage) => {
      try {
        await window.__TAURI_INTERNALS__.invoke("open_external_link", {
          url: "javascript:alert(1)",
        });
        return { rejected: false, message: "" };
      } catch (error) {
        return { rejected: true, message: String(error?.message ?? error) };
      }
    },
    BLOCKED_MESSAGE,
  );
  assert(
    backendBlocked.rejected && backendBlocked.message.includes(BLOCKED_MESSAGE),
    "Backend must reject blocked external links",
    backendBlocked,
  );

  await page(cdp, () => {
    window.__e2eOpenerCalls = [];
    const originalFetch = window.fetch.bind(window);
    window.__e2eFetchOriginal = originalFetch;
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input?.url ?? "");
      if (url.includes("open_external_link")) {
        let body = null;
        try {
          body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        } catch {
          body = null;
        }
        window.__e2eOpenerCalls.push({ url, body });
        return Promise.resolve(
          new Response("null", {
            status: 200,
            headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
          }),
        );
      }
      return window.__e2eFetchOriginal.call(window, input, init);
    };
    return true;
  });

  const clickedAllowed = await page(
    cdp,
    (href) => {
      const anchor = [
        ...document.querySelectorAll('section[aria-labelledby="todos-heading"] .markdown-body a'),
      ].find((node) => node.getAttribute("href") === href);
      if (!anchor) {
        return false;
      }
      anchor.click();
      return true;
    },
    ALLOWED_LINK,
  );
  assert(clickedAllowed, "Could not find the rendered allowed link.");
  await waitFor(
    cdp,
    () => (window.__e2eOpenerCalls?.length ?? 0) === 1,
    [],
    "allowed link to reach the native opener",
  );
  const openerCalls = await page(cdp, () => window.__e2eOpenerCalls);
  assert(
    openerCalls[0]?.body?.url === ALLOWED_LINK,
    "Allowed link must pass the exact URL to the opener",
    openerCalls,
  );

  const injected = await page(cdp, () => {
    const body = document.querySelector('section[aria-labelledby="todos-heading"] .markdown-body');
    if (!body) {
      return false;
    }
    const anchor = document.createElement("a");
    anchor.id = "e2e-injected-blocked-link";
    anchor.href = "file:///C:/Windows/win.ini";
    anchor.textContent = "injected blocked link";
    body.appendChild(anchor);
    anchor.click();
    return true;
  });
  assert(injected, "Could not inject the blocked link check.");
  await waitForNotice(cdp, BLOCKED_MESSAGE);
  await sleep(150);
  const blockedClick = await page(cdp, () => ({
    calls: [...(window.__e2eOpenerCalls ?? [])],
    href: location.href,
  }));
  assert(
    blockedClick.calls.length === 1,
    "Clicking a blocked link must never reach the native opener",
    blockedClick,
  );
  assert(
    !blockedClick.href.toLowerCase().startsWith("file:"),
    "Clicking a blocked link must not navigate the webview",
    blockedClick,
  );

  await page(cdp, () => {
    document.getElementById("e2e-injected-blocked-link")?.remove();
    if (window.__e2eFetchOriginal) {
      window.fetch = window.__e2eFetchOriginal;
      delete window.__e2eFetchOriginal;
    }
    return true;
  });
}

async function verifyTrustAndTerminal(cdp, noteId) {
  console.log("[6/11] Verifying trust confirmation and terminal run...");
  await clickSelector(cdp, "#note-tab-commands");
  await waitFor(
    cdp,
    () => !document.querySelector("#note-panel-commands")?.hasAttribute("hidden"),
    [],
    "Commands tab active for command workflow",
  );
  await clickText(cdp, "Add command", 'section[aria-labelledby="commands-heading"]');
  await setField(cdp, "#command-title", COMMAND_TITLE);
  await setField(cdp, 'section[aria-labelledby="commands-heading"] form select', "cmd");
  await setField(cdp, "#command-cwd", WORK_DIR);
  await setField(cdp, 'section[aria-labelledby="commands-heading"] form textarea', COMMAND_TEXT);
  await clickText(cdp, "Add variable", 'section[aria-labelledby="commands-heading"] form');
  await setField(cdp, 'input[aria-label="Environment variable name 1"]', COMMAND_ENV_KEY);
  await setField(cdp, 'input[aria-label="Value for environment variable 1"]', COMMAND_ENV_VALUE);
  await clickText(cdp, "Add command", 'section[aria-labelledby="commands-heading"] form');
  const command = await waitFor(
    cdp,
    async ({ noteId, title, cwd, commandText, envKey, envValue }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.commands.find((entry) => entry.noteId === noteId && entry.title === title);
      if (!item || item.shell !== "cmd" || item.cwd !== cwd || item.commandText !== commandText) {
        return false;
      }
      if (
        item.envVars.length !== 1 ||
        item.envVars[0].key !== envKey ||
        item.envVars[0].value !== envValue
      ) {
        return false;
      }
      return item;
    },
    [
      {
        noteId,
        title: COMMAND_TITLE,
        cwd: WORK_DIR,
        commandText: COMMAND_TEXT,
        envKey: COMMAND_ENV_KEY,
        envValue: COMMAND_ENV_VALUE,
      },
    ],
    "command saved with environment variable",
  );
  await waitForText(cdp, COMMAND_TITLE, 'section[aria-labelledby="commands-heading"]');
  await waitForText(cdp, "1 env var", 'section[aria-labelledby="commands-heading"]');
  await clickAria(
    cdp,
    `Hide command ${COMMAND_TITLE} from floating sticky`,
    'section[aria-labelledby="commands-heading"]',
  );
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.commands.find((entry) => entry.id === id);
      return item?.showOnSticky === false;
    },
    [command.id],
    "command hidden from floating sticky is saved",
  );
  await clickAria(
    cdp,
    `Show command ${COMMAND_TITLE} on floating sticky`,
    'section[aria-labelledby="commands-heading"]',
  );
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.commands.find((entry) => entry.id === id);
      return item?.showOnSticky === true;
    },
    [command.id],
    "command shown on floating sticky is saved",
  );

  const runLabel = `Run command ${COMMAND_TITLE} in terminal dock`;
  await clickAria(cdp, runLabel);
  await waitFor(
    cdp,
    ({ title, cwd, commandText, envKey, envValue }) => {
      const dialog = document.querySelector("dialog[open]");
      if (!dialog) {
        return false;
      }
      const text = (dialog.textContent ?? "").replace(/\s+/g, " ");
      const envSection = dialog.querySelector('section[aria-label="Environment variables"]');
      const envText = (envSection?.textContent ?? "").replace(/\s+/g, " ");
      return (
        text.includes("Run this command?") &&
        text.includes(title) &&
        text.includes(cwd) &&
        text.includes(commandText) &&
        text.includes("Trust this note") &&
        !!dialog.querySelector('input[type="checkbox"]') &&
        text.includes("Environment variables") &&
        envText.includes(envKey) &&
        envText.includes(envValue) &&
        text.includes("Passed to the process environment. Not added to the command text.")
      );
    },
    [
      {
        title: COMMAND_TITLE,
        cwd: WORK_DIR,
        commandText: COMMAND_TEXT,
        envKey: COMMAND_ENV_KEY,
        envValue: COMMAND_ENV_VALUE,
      },
    ],
    "run confirmation dialog with command details and environment variables",
  );
  await clickSelector(cdp, "dialog[open] .btn-secondary");
  await waitFor(
    cdp,
    () => !document.querySelector("dialog[open]"),
    [],
    "run dialog close after Cancel",
  );
  assert(
    !(await page(cdp, () => !!document.querySelector("[data-terminal-dock]"))),
    "Cancelling the run confirmation must not start a terminal tab.",
  );
  const afterCancel = await page(
    cdp,
    async (noteId) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === noteId);
      const runs = await window.__TAURI_INTERNALS__.invoke("list_command_runs", { noteId });
      return { trustedForCommands: note?.trustedForCommands ?? null, runCount: runs.length };
    },
    noteId,
  );
  assert(
    afterCancel.trustedForCommands === false,
    "Cancelling the run confirmation must not mark the note trusted.",
    afterCancel,
  );
  assert(
    afterCancel.runCount === 0,
    "Cancelling the run confirmation must not record a command run.",
    afterCancel,
  );

  await clickAria(cdp, runLabel);
  await waitFor(cdp, () => !!document.querySelector("dialog[open]"), [], "run dialog reopen");
  await clickSelector(cdp, 'dialog[open] input[type="checkbox"]');
  await waitFor(
    cdp,
    () => document.querySelector('dialog[open] input[type="checkbox"]')?.checked === true,
    [],
    "trust checkbox checked",
  );
  await clickSelector(cdp, "dialog[open] .btn-run");
  await waitFor(
    cdp,
    () => !document.querySelector("dialog[open]"),
    [],
    "run dialog close after confirmation",
    15000,
  );
  await waitForNotice(cdp, "Note trusted for commands. Run skips the dialog from now on.");
  await waitForText(cdp, "This note is trusted for commands. Run skips the confirmation dialog.");
  await waitFor(
    cdp,
    ({ label, token, envValue }) => {
      const dock = document.querySelector("[data-terminal-dock]");
      if (!dock) {
        return false;
      }
      const tab = [...dock.querySelectorAll('[role="tab"]')].find((node) =>
        (node.textContent ?? "").includes(label),
      );
      const output = dock.querySelector(".xterm-rows")?.textContent ?? "";
      return !!tab && output.includes(token) && output.includes(envValue);
    },
    [{ label: COMMAND_TITLE, token: TERMINAL_TOKEN, envValue: COMMAND_ENV_VALUE }],
    "terminal output from confirmed run with environment variable",
    20000,
  );
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === id);
      return !!note && note.trustedForCommands === true;
    },
    [noteId],
    "note trust saved",
  );
  await waitFor(
    cdp,
    async ({ noteId, commandId, title, cwd, commandText, envKey, envValue }) => {
      const runs = await window.__TAURI_INTERNALS__.invoke("list_command_runs", { noteId });
      const run = runs[0];
      if (!run || runs.length !== 1) {
        return false;
      }
      if (
        run.status !== "completed" ||
        run.exitCode !== 0 ||
        run.commandId !== commandId ||
        run.title !== title ||
        run.shell !== "cmd" ||
        run.cwd !== cwd ||
        run.commandText !== commandText ||
        run.runMode !== "tab" ||
        !run.startedAt ||
        !run.endedAt
      ) {
        return false;
      }
      return (
        run.envVars.length === 1 &&
        run.envVars[0].key === envKey &&
        run.envVars[0].value === envValue
      );
    },
    [
      {
        noteId,
        commandId: command.id,
        title: COMMAND_TITLE,
        cwd: WORK_DIR,
        commandText: COMMAND_TEXT,
        envKey: COMMAND_ENV_KEY,
        envValue: COMMAND_ENV_VALUE,
      },
    ],
    "completed command run history with exit code and environment snapshot",
    15000,
  );
  await clickAria(cdp, `Close terminal tab ${COMMAND_TITLE}`);
  await waitFor(
    cdp,
    () => !document.querySelector("[data-terminal-dock]"),
    [],
    "terminal dock close after first run",
  );

  await clickText(cdp, "History", 'section[aria-labelledby="commands-heading"]');
  await waitFor(
    cdp,
    ({ title, cwd, envKey, envValue }) => {
      const dialog = document.querySelector("dialog[open]");
      if (!dialog) {
        return false;
      }
      const text = (dialog.textContent ?? "").replace(/\s+/g, " ");
      return (
        text.includes("Command history") &&
        text.includes(title) &&
        text.includes("Completed") &&
        text.includes("Exit code 0") &&
        text.includes(cwd) &&
        text.includes("Terminal tab") &&
        text.includes(envKey) &&
        text.includes(envValue) &&
        text.includes("1 run recorded") &&
        text.includes("Started ") &&
        text.includes("Ended ")
      );
    },
    [
      {
        title: COMMAND_TITLE,
        cwd: WORK_DIR,
        envKey: COMMAND_ENV_KEY,
        envValue: COMMAND_ENV_VALUE,
      },
    ],
    "command history dialog with completed run details",
  );
  await clickText(cdp, "Refresh", "dialog[open]");
  await waitFor(
    cdp,
    () => {
      const dialog = document.querySelector("dialog[open]");
      if (!dialog) {
        return false;
      }
      const refresh = [...dialog.querySelectorAll("button")].find((node) => {
        const clone = node.cloneNode(true);
        clone.querySelectorAll(".material-symbols-outlined, kbd").forEach((el) => el.remove());
        return (clone.textContent ?? "").replace(/\s+/g, " ").trim() === "Refresh";
      });
      const text = (dialog.textContent ?? "").replace(/\s+/g, " ");
      return (
        refresh instanceof HTMLButtonElement &&
        !refresh.disabled &&
        text.includes("Completed") &&
        text.includes("Exit code 0")
      );
    },
    [],
    "command history refresh",
  );
  await clickAria(cdp, "Close command history");
  await waitFor(
    cdp,
    () => !document.querySelector("dialog[open]"),
    [],
    "command history dialog close",
  );

  await clickAria(cdp, runLabel);
  await waitFor(
    cdp,
    ({ label, token, envValue }) => {
      const dock = document.querySelector("[data-terminal-dock]");
      if (!dock) {
        return false;
      }
      const tab = [...dock.querySelectorAll('[role="tab"]')].find((node) =>
        (node.textContent ?? "").includes(label),
      );
      const output = dock.querySelector(".xterm-rows")?.textContent ?? "";
      return !!tab && output.includes(token) && output.includes(envValue);
    },
    [{ label: COMMAND_TITLE, token: TERMINAL_TOKEN, envValue: COMMAND_ENV_VALUE }],
    "trusted run output without confirmation",
    20000,
  );
  assert(
    !(await page(cdp, () => !!document.querySelector("dialog[open]"))),
    "A trusted note must run without reopening the confirmation dialog.",
  );

  const initialFontSize = await page(
    cdp,
    async () => (await window.__TAURI_INTERNALS__.invoke("bootstrap")).settings.terminalFontSize,
  );
  await waitFor(
    cdp,
    (label) =>
      document
        .querySelector('[data-terminal-dock] span[title="Terminal font size"]')
        ?.textContent?.trim() === label,
    [`${initialFontSize} pt`],
    "terminal font size readout",
  );
  await clickAria(cdp, "Increase terminal font size");
  await waitFor(
    cdp,
    async (next) => {
      const label = document
        .querySelector('[data-terminal-dock] span[title="Terminal font size"]')
        ?.textContent?.trim();
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return label === `${next} pt` && data.settings.terminalFontSize === next;
    },
    [initialFontSize + 1],
    "terminal font size increase saved",
  );
  await clickAria(cdp, "Decrease terminal font size");
  await waitFor(
    cdp,
    async (restored) => {
      const label = document
        .querySelector('[data-terminal-dock] span[title="Terminal font size"]')
        ?.textContent?.trim();
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return label === `${restored} pt` && data.settings.terminalFontSize === restored;
    },
    [initialFontSize],
    "terminal font size restore saved",
  );

  await clickAria(cdp, "Search terminal output");
  await waitFor(
    cdp,
    () => !!document.querySelector('input[aria-label="Find in terminal output"]'),
    [],
    "terminal search input",
  );
  await setField(cdp, 'input[aria-label="Find in terminal output"]', TERMINAL_TOKEN);
  await waitFor(
    cdp,
    () => {
      const dock = document.querySelector("[data-terminal-dock]");
      if (!dock) {
        return false;
      }
      const status = dock.querySelector('[role="status"][aria-live="polite"]');
      const copy = dock.querySelector('button[aria-label="Copy selection"]');
      const text = (status?.textContent ?? "").replace(/\s+/g, " ").trim();
      return /^\d+ of \d+$/.test(text) && copy instanceof HTMLButtonElement && !copy.disabled;
    },
    [],
    "terminal search result with selected match",
  );
  await clickAria(cdp, "Next match");
  await waitFor(
    cdp,
    () => {
      const status = document.querySelector(
        '[data-terminal-dock] [role="status"][aria-live="polite"]',
      );
      return /^\d+ of \d+$/.test((status?.textContent ?? "").replace(/\s+/g, " ").trim());
    },
    [],
    "terminal search next match",
  );
  await clickAria(cdp, "Previous match");
  await waitFor(
    cdp,
    () => {
      const status = document.querySelector(
        '[data-terminal-dock] [role="status"][aria-live="polite"]',
      );
      return /^\d+ of \d+$/.test((status?.textContent ?? "").replace(/\s+/g, " ").trim());
    },
    [],
    "terminal search previous match",
  );
  await waitFor(
    cdp,
    () => {
      const copy = document.querySelector(
        '[data-terminal-dock] button[aria-label="Copy selection"]',
      );
      return copy instanceof HTMLButtonElement && !copy.disabled;
    },
    [],
    "copy selection enabled after search navigation",
  );
  await clickSelectorWithMouse(cdp, '[data-terminal-dock] button[aria-label="Copy selection"]');
  await waitForNotice(cdp, "Copied selection.");
  const clipboard = (await readClipboard(cdp)).replace(/\r?\n$/, "");
  assert(
    clipboard === TERMINAL_TOKEN,
    "Copy selection must copy the selected terminal text to the clipboard.",
    { clipboard },
  );
  await setField(cdp, 'input[aria-label="Find in terminal output"]', "zz-no-terminal-match-zz");
  await waitFor(
    cdp,
    () => {
      const status = document.querySelector(
        '[data-terminal-dock] [role="status"][aria-live="polite"]',
      );
      return (status?.textContent ?? "").replace(/\s+/g, " ").trim() === "No matches";
    },
    [],
    "terminal search no matches state",
  );
  await clickAria(cdp, "Close search");
  await waitFor(
    cdp,
    () => !document.querySelector('input[aria-label="Find in terminal output"]'),
    [],
    "terminal search close",
  );
  await clickAria(cdp, "Clear terminal");
  await waitFor(
    cdp,
    (tokens) => {
      const output = document.querySelector("[data-terminal-dock] .xterm-rows")?.textContent ?? "";
      return tokens.every((token) => !output.includes(token));
    },
    [[TERMINAL_TOKEN, COMMAND_ENV_VALUE]],
    "terminal clear removes output",
  );
  await clickAria(cdp, `Close terminal tab ${COMMAND_TITLE}`);
  await waitFor(
    cdp,
    () => !document.querySelector("[data-terminal-dock]"),
    [],
    "terminal dock close after trusted run",
  );
  return command.id;
}

async function verifyStickySync(cdp, noteId) {
  console.log("[7/11] Verifying two-way sticky note sync...");
  await clickSelector(cdp, "#note-tab-todos");
  await waitFor(
    cdp,
    () => !document.querySelector("#note-panel-todos")?.hasAttribute("hidden"),
    [],
    "Todos tab active before sticky workflow",
  );
  await page(
    cdp,
    async (noteId) => {
      await window.__TAURI_INTERNALS__.invoke("create_code_block", {
        noteId,
        title: "Sticky snippet",
        language: "typescript",
        code: "jwt.verify(token, jwks.get(kid))",
      });
      return true;
    },
    noteId,
  );
  await waitFor(
    cdp,
    async (noteId) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return data.codeBlocks.some((block) => block.noteId === noteId);
    },
    [noteId],
    "sticky code snippet saved",
  );
  const attachment = await page(
    cdp,
    async (noteId, sourcePath) =>
      await window.__TAURI_INTERNALS__.invoke("add_attachment_copy", { noteId, sourcePath }),
    noteId,
    path.join(WORK_DIR, "e2e-note.txt"),
  );
  assert(
    attachment?.originalName === "e2e-note.txt" && attachment?.showOnSticky === true,
    "Attachment fixture was not created in a sticky-visible state.",
    attachment,
  );
  await page(cdp, () => {
    window.__E2E_RELOADING__ = true;
    return true;
  });
  await cdp.send("Page.reload");
  await waitFor(
    cdp,
    (title) =>
      !window.__E2E_RELOADING__ &&
      document.readyState === "complete" &&
      document.querySelector('input[id^="note-title-"]')?.value === title,
    [NOTE_FINAL],
    "main window reload after seeding sticky fixtures",
    20000,
  );
  await waitFor(
    cdp,
    () => {
      const code = document.querySelector('section[aria-labelledby="code-heading"]');
      const codeTitles = [...(code?.querySelectorAll('input[id^="code-title-"]') ?? [])];
      const attachments = document.querySelector('section[aria-labelledby="attachments-heading"]');
      return (
        codeTitles.some((input) => input.value === "Sticky snippet") &&
        (attachments?.textContent ?? "").includes("e2e-note.txt")
      );
    },
    [],
    "main window shows seeded code and attachment before sticky sync",
  );
  await clickAria(cdp, "Pop out floating note");
  const stickyTarget = await waitForTarget(
    PORT,
    (target) => target.id !== mainTargetId,
    "the floating note window",
    30000,
  );
  stickyTargetId = stickyTarget.id;
  stickyCdp = await Cdp.connect(stickyTarget.webSocketDebuggerUrl);
  await waitFor(
    stickyCdp,
    () =>
      document.documentElement.classList.contains("sticky-window") &&
      !!document.querySelector("h1") &&
      !!document.querySelector('[aria-label="Dock to main window"]'),
    [],
    "the floating note window ready",
    20000,
  );
  await waitFor(
    stickyCdp,
    (title) => document.querySelector("h1")?.textContent?.trim() === title,
    [NOTE_FINAL],
    "the floating note title",
  );
  await waitFor(
    stickyCdp,
    () => {
      const button = [...document.querySelectorAll("button[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === "Pinned on top",
      );
      const icon = button?.querySelector(".material-symbols-outlined");
      return (
        button?.getAttribute("aria-pressed") === "true" &&
        /FILL["']?\s*1/.test(icon?.getAttribute("style") ?? "")
      );
    },
    [],
    "floating pin-on-top starts filled when pinned",
  );
  await clickAria(stickyCdp, "Pinned on top");
  await waitFor(
    stickyCdp,
    () => {
      const button = [...document.querySelectorAll("button[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === "Pin on top",
      );
      const icon = button?.querySelector(".material-symbols-outlined");
      return (
        button?.getAttribute("aria-pressed") === "false" &&
        /FILL["']?\s*0/.test(icon?.getAttribute("style") ?? "")
      );
    },
    [],
    "floating pin-on-top switches to outlined when unpinned",
  );
  await clickAria(stickyCdp, "Pin on top");
  await waitFor(
    stickyCdp,
    () => {
      const button = [...document.querySelectorAll("button[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === "Pinned on top",
      );
      const icon = button?.querySelector(".material-symbols-outlined");
      return (
        button?.getAttribute("aria-pressed") === "true" &&
        /FILL["']?\s*1/.test(icon?.getAttribute("style") ?? "")
      );
    },
    [],
    "floating pin-on-top returns to filled when pinned again",
  );
  await waitForText(stickyCdp, TODO_FINAL, null, 15000);
  await waitFor(
    stickyCdp,
    (commandTitle) => {
      const section = document.querySelector('section[aria-label="Note content"]');
      const content = section?.querySelector(".sticky-note-content");
      const wrapper = content?.querySelector(".note-table-scroll");
      const table = wrapper?.querySelector("table");
      const link = content?.querySelector("ul a");
      const text = content?.textContent ?? "";
      const checklistItems = [
        ...(content?.querySelectorAll('ul[data-type="taskList"] li[data-type="taskItem"]') ?? []),
      ];
      const completedCheckbox = checklistItems[0]?.querySelector('input[type="checkbox"]');
      const openCheckbox = checklistItems[1]?.querySelector('input[type="checkbox"]');
      const sectionHeadings = [...document.querySelectorAll("main > section > h2")].map((heading) =>
        heading.textContent?.trim(),
      );
      const codeSection = document.querySelector('section[aria-label="Code snippets"]');
      const codeText = codeSection?.textContent ?? "";
      const attachmentSection = document.querySelector('section[aria-label="Attachments"]');
      const attachmentText = attachmentSection?.textContent ?? "";
      const commandSection = document.querySelector('section[aria-label="Commands"]');
      const commandText = commandSection?.textContent ?? "";
      return (
        !!section &&
        !!codeSection &&
        sectionHeadings.length === 0 &&
        codeText.includes("Sticky snippet") &&
        codeText.includes("jwt.verify(token, jwks.get(kid))") &&
        attachmentText.includes("e2e-note.txt") &&
        commandText.includes(commandTitle) &&
        !!content?.querySelector("h2 strong") &&
        !!content.querySelector("h2 em") &&
        !!content.querySelector("h2 u") &&
        !!content.querySelector("h2 s") &&
        !!link &&
        link.getAttribute("href") === "https://example.com/note" &&
        link.getAttribute("target") === "_blank" &&
        link.getAttribute("rel") === "noopener noreferrer" &&
        checklistItems.length === 2 &&
        checklistItems[0]?.getAttribute("data-checked") === "true" &&
        completedCheckbox?.disabled === true &&
        completedCheckbox?.checked === true &&
        completedCheckbox?.getAttribute("aria-label") ===
          "Completed checklist item: Verify backup" &&
        checklistItems[1]?.getAttribute("data-checked") === "false" &&
        openCheckbox?.disabled === true &&
        openCheckbox?.checked === false &&
        openCheckbox?.getAttribute("aria-label") === "Open checklist item: Notify team" &&
        !!wrapper &&
        wrapper.getAttribute("tabindex") === "0" &&
        wrapper.getAttribute("role") === "region" &&
        getComputedStyle(wrapper).overflowX === "auto" &&
        !!table &&
        table.querySelectorAll("tr").length === 2 &&
        !!table.querySelector("colgroup > col") &&
        text.includes("Release notes") &&
        text.includes("Step") &&
        text.includes("Ship") &&
        text.includes("Priya")
      );
    },
    [COMMAND_TITLE],
    "the floating note renders rich note content with a scrollable table",
    15000,
  );

  await clickSelector(cdp, "#note-tab-code");
  await clickAria(
    cdp,
    "Hide Sticky snippet from floating sticky",
    'section[aria-labelledby="code-heading"]',
  );
  await waitFor(
    cdp,
    async (noteId) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const block = data.codeBlocks.find((item) => item.noteId === noteId);
      return block?.showOnSticky === false;
    },
    [noteId],
    "code snippet hidden from floating sticky is saved",
  );
  await waitFor(
    stickyCdp,
    () =>
      !(document.querySelector('section[aria-label="Code snippets"]')?.textContent ?? "").includes(
        "Sticky snippet",
      ),
    [],
    "floating sticky hides the hidden code snippet",
    15000,
  );
  await clickAria(
    cdp,
    "Show Sticky snippet on floating sticky",
    'section[aria-labelledby="code-heading"]',
  );
  await waitForText(stickyCdp, "Sticky snippet", 'section[aria-label="Code snippets"]', 15000);

  await clickSelector(cdp, "#note-tab-attachments");
  await waitFor(
    cdp,
    () =>
      !document.querySelector("#note-panel-attachments")?.hasAttribute("hidden") &&
      !!document.querySelector('section[aria-labelledby="attachments-heading"]'),
    [],
    "Files tab active for attachment visibility",
  );
  await clickAria(
    cdp,
    "Hide e2e-note.txt from floating sticky",
    'section[aria-labelledby="attachments-heading"]',
  );
  await waitFor(
    cdp,
    async (noteId) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.attachments.find((entry) => entry.noteId === noteId);
      return item?.showOnSticky === false;
    },
    [noteId],
    "attachment hidden from floating sticky is saved",
  );
  await waitFor(
    stickyCdp,
    () => !(document.body.textContent ?? "").includes("e2e-note.txt"),
    [],
    "floating sticky hides the hidden attachment",
    15000,
  );
  await clickAria(
    cdp,
    "Show e2e-note.txt on floating sticky",
    'section[aria-labelledby="attachments-heading"]',
  );
  await waitForText(stickyCdp, "e2e-note.txt", 'section[aria-label="Attachments"]', 15000);

  await clickSelector(cdp, "#note-tab-todos");
  await clickAria(
    cdp,
    `Hide todo "${TODO_FINAL}" from floating sticky`,
    'section[aria-labelledby="todos-heading"]',
  );
  await waitFor(
    cdp,
    async (noteId, title) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const item = data.todos.find((entry) => entry.noteId === noteId && entry.title === title);
      return item?.showOnSticky === false;
    },
    [noteId, TODO_FINAL],
    "todo hidden from floating sticky is saved",
  );
  await waitFor(
    stickyCdp,
    (title) => !(document.body.textContent ?? "").includes(title),
    [TODO_FINAL],
    "floating sticky hides the hidden todo",
    15000,
  );
  await clickAria(
    cdp,
    `Show todo "${TODO_FINAL}" on floating sticky`,
    'section[aria-labelledby="todos-heading"]',
  );
  await waitForText(stickyCdp, TODO_FINAL, null, 15000);

  await clickText(stickyCdp, "Add todo");
  await setField(stickyCdp, "#sticky-todo-title", STICKY_TODO);
  await clickText(stickyCdp, "Add");
  const stickyTodo = await waitFor(
    cdp,
    async ({ noteId, title }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return data.todos.find((item) => item.noteId === noteId && item.title === title) ?? false;
    },
    [{ noteId, title: STICKY_TODO }],
    "todo created in the sticky window saved",
  );
  await waitForText(stickyCdp, STICKY_TODO);
  await waitFor(
    cdp,
    (title) => {
      const section = document.querySelector('section[aria-labelledby="todos-heading"]');
      return !!section && (section.textContent ?? "").includes(title);
    },
    [STICKY_TODO],
    "main window receiving the todo added in the sticky window",
  );

  await clickAria(cdp, `Mark "${STICKY_TODO}" as done`);
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const todo = data.todos.find((item) => item.id === id);
      return !!todo && todo.status === "done";
    },
    [stickyTodo.id],
    "todo completion saved from the main window",
  );
  await waitFor(
    cdp,
    (title) => {
      const checkbox = [...document.querySelectorAll('input[type="checkbox"]')].find(
        (input) => input.getAttribute("aria-label") === `Mark "${title}" as open`,
      );
      return !!checkbox && checkbox.checked;
    },
    [STICKY_TODO],
    "main window showing the completed todo",
  );
  await waitFor(
    stickyCdp,
    (title) => {
      const checkbox = [...document.querySelectorAll('input[type="checkbox"]')].find(
        (input) => input.getAttribute("aria-label") === `Mark "${title}" as open`,
      );
      return !!checkbox && checkbox.checked;
    },
    [STICKY_TODO],
    "sticky window reflecting the completion from the main window",
  );

  assertNoConsoleErrors(stickyCdp, "Floating note window");
  await page(stickyCdp, () => {
    setTimeout(() => {
      const button = [...document.querySelectorAll("[aria-label]")].find(
        (node) => node.getAttribute("aria-label") === "Dock to main window",
      );
      button?.click();
    }, 100);
    return true;
  });
  await waitForTargetGone(PORT, stickyTargetId, "the floating note window to dock", 20000);
  stickyCdp.close();
  stickyCdp = null;
  stickyTargetId = null;
  await waitForText(cdp, NOTE_FINAL, 'section[aria-label="Notes"]');
  return stickyTodo.id;
}

async function verifyDeleteAndRestore(
  cdp,
  projectId,
  noteId,
  todoId,
  stickyTodoId,
  commandId,
  expectedNoteBody,
) {
  console.log("[8/11] Deleting and restoring the note...");
  await clickAria(cdp, "Delete note");
  await waitFor(
    cdp,
    () => (document.querySelector("dialog[open]")?.textContent ?? "").includes("Delete this note?"),
    [],
    "note delete confirmation dialog",
  );
  await clickSelector(cdp, "dialog[open] .btn-secondary");
  await waitFor(
    cdp,
    () => !document.querySelector("dialog[open]"),
    [],
    "delete dialog close after Cancel",
  );
  assert(
    await page(
      cdp,
      async (id) => {
        const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
        return data.notes.some((note) => note.id === id);
      },
      noteId,
    ),
    "Cancelling delete must keep the note.",
  );

  await clickAria(cdp, "Delete note");
  await waitFor(
    cdp,
    () => (document.querySelector("dialog[open]")?.textContent ?? "").includes("Delete this note?"),
    [],
    "note delete confirmation dialog",
  );
  await clickSelector(cdp, "dialog[open] .btn-danger");
  await waitFor(
    cdp,
    () => !document.querySelector("dialog[open]"),
    [],
    "delete dialog close after confirmation",
    15000,
  );
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return !data.notes.some((note) => note.id === id);
    },
    [noteId],
    "deleted note removed from the active workspace",
  );
  await waitFor(
    cdp,
    (title) =>
      ![...document.querySelectorAll('section[aria-label="Notes"] article h3')].some(
        (node) => node.textContent?.trim() === title,
      ),
    [NOTE_FINAL],
    "deleted note removed from the note list",
  );

  await clickText(cdp, "Data");
  await waitFor(
    cdp,
    () => !!document.querySelector('[role="menu"][aria-label="Data and backups"]'),
    [],
    "data menu open",
  );
  await clickText(cdp, "Recently deleted", '[role="menu"][aria-label="Data and backups"]');
  await waitFor(
    cdp,
    () => (document.querySelector("dialog[open]")?.textContent ?? "").includes("Recently deleted"),
    [],
    "recently deleted dialog open",
  );
  await clickAria(cdp, `Restore note ${NOTE_FINAL}`);
  await waitForNotice(cdp, `Note "${NOTE_FINAL}" restored.`, 15000);
  await waitFor(
    cdp,
    (title) => {
      const dialog = document.querySelector("dialog[open]");
      if (!dialog || !(dialog.textContent ?? "").includes("Recently deleted")) {
        return false;
      }
      return ![...dialog.querySelectorAll("[aria-label]")].some(
        (node) => node.getAttribute("aria-label") === `Restore note ${title}`,
      );
    },
    [NOTE_FINAL],
    "restored note removed from Recently deleted",
  );
  await clickText(cdp, "Close", "dialog[open] footer");
  await waitFor(
    cdp,
    () => !document.querySelector("dialog[open]"),
    [],
    "recently deleted dialog close",
  );

  await waitFor(
    cdp,
    (title) => {
      const button = [
        ...document.querySelectorAll('section[aria-label="Notes"] article button'),
      ].find((node) => node.querySelector("h3")?.textContent?.trim() === title);
      if (!button) {
        return false;
      }
      if (button.getAttribute("aria-current") !== "true") {
        button.click();
      }
      return true;
    },
    [NOTE_FINAL],
    "restored note card appears",
  );
  await waitFor(
    cdp,
    (title) => {
      const input = document.querySelector('input[id^="note-title-"]');
      return input instanceof HTMLInputElement && input.value === title;
    },
    [NOTE_FINAL],
    "restored note opens with its title",
  );
  await waitForText(cdp, TODO_FINAL, 'section[aria-labelledby="todos-heading"]');
  await waitForText(cdp, STICKY_TODO, 'section[aria-labelledby="todos-heading"]');
  await waitForText(
    cdp,
    "This note is trusted for commands.",
    'section[aria-labelledby="commands-heading"]',
  );
  await waitForText(cdp, COMMAND_TITLE, 'section[aria-labelledby="commands-heading"]');
  await waitFor(
    cdp,
    (href) => {
      const body = document.querySelector(
        'section[aria-labelledby="todos-heading"] .markdown-body',
      );
      if (!body) {
        return false;
      }
      return [...body.querySelectorAll("a")].some((anchor) => anchor.getAttribute("href") === href);
    },
    [ALLOWED_LINK],
    "restored note markdown links to render",
  );
  const restoredState = await page(
    cdp,
    async ({
      projectId,
      noteId,
      todoId,
      stickyTodoId,
      commandId,
      projectName,
      noteTitle,
      noteBody,
      todoTitle,
      todoBody,
      stickyTitle,
      commandTitle,
      commandText,
      cwd,
      envKey,
      envValue,
    }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const runs = await window.__TAURI_INTERNALS__.invoke("list_command_runs", { noteId });
      const project = data.projects.find((item) => item.id === projectId);
      const note = data.notes.find((item) => item.id === noteId);
      const todo = data.todos.find((item) => item.id === todoId);
      const stickyTodo = data.todos.find((item) => item.id === stickyTodoId);
      const command = data.commands.find((item) => item.id === commandId);
      return {
        projectOk: !!project && project.name === projectName,
        noteOk:
          !!note &&
          note.projectId === projectId &&
          note.title === noteTitle &&
          note.bodyHtml === noteBody &&
          note.trustedForCommands === true,
        todoOk: !!todo && todo.title === todoTitle && todo.bodyMarkdown === todoBody,
        stickyTodoOk:
          !!stickyTodo && stickyTodo.title === stickyTitle && stickyTodo.status === "done",
        commandOk:
          !!command &&
          command.title === commandTitle &&
          command.commandText === commandText &&
          command.cwd === cwd &&
          command.shell === "cmd" &&
          command.envVars.length === 1 &&
          command.envVars[0].key === envKey &&
          command.envVars[0].value === envValue,
        runsOk:
          runs.length === 2 &&
          runs.every((run) => run.status === "completed" && run.exitCode === 0),
      };
    },
    {
      projectId,
      noteId,
      todoId,
      stickyTodoId,
      commandId,
      projectName: PROJECT_FINAL,
      noteTitle: NOTE_FINAL,
      noteBody: expectedNoteBody,
      todoTitle: TODO_FINAL,
      todoBody: EDITED_LINK_BODY,
      stickyTitle: STICKY_TODO,
      commandTitle: COMMAND_TITLE,
      commandText: COMMAND_TEXT,
      cwd: WORK_DIR,
      envKey: COMMAND_ENV_KEY,
      envValue: COMMAND_ENV_VALUE,
    },
  );
  assert(
    restoredState.projectOk &&
      restoredState.noteOk &&
      restoredState.todoOk &&
      restoredState.stickyTodoOk &&
      restoredState.commandOk,
    "Restored note data did not match what was deleted",
    restoredState,
  );
}

async function verifyArchiveAndTemplates(cdp, projectId, noteId, expectedNoteBody) {
  console.log("[9/11] Verifying archive, restore, and templates...");
  await clickAria(cdp, "Archive note");
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === id);
      return !!note && typeof note.archivedAt === "string" && note.archivedAt.length > 0;
    },
    [noteId],
    "note archive saved",
  );
  await waitFor(
    cdp,
    (title) =>
      ![...document.querySelectorAll('section[aria-label="Notes"] article h3')].some(
        (node) => node.textContent?.trim() === title,
      ),
    [NOTE_FINAL],
    "archived note hidden from notes list",
  );
  await clickSelector(cdp, "[data-data-menu] > button");
  await clickText(cdp, "Archived notes", '[role="menu"][aria-label="Data and backups"]');
  await waitFor(
    cdp,
    (title) => {
      const dialog = document.querySelector("dialog[open]");
      if (!dialog || !dialog.textContent?.includes("Archived notes")) {
        return false;
      }
      return [...dialog.querySelectorAll("li")].some((item) => item.textContent?.includes(title));
    },
    [NOTE_FINAL],
    "archived note listed in Archived notes dialog",
  );
  await clickAria(cdp, `Restore note ${NOTE_FINAL}`);
  await waitFor(
    cdp,
    async (id) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find((item) => item.id === id);
      return !!note && note.archivedAt === null;
    },
    [noteId],
    "note restore saved",
  );
  await clickText(cdp, "Close", "dialog[open]");
  await waitFor(
    cdp,
    (title) => {
      const heading = [...document.querySelectorAll('section[aria-label="Notes"] article h3')].find(
        (node) => node.textContent?.trim() === title,
      );
      const button = heading?.closest("button");
      if (!button) {
        return false;
      }
      if (button.getAttribute("aria-current") !== "true") {
        button.click();
      }
      return true;
    },
    [NOTE_FINAL],
    "restored note card appears",
  );
  await waitFor(
    cdp,
    (title) => {
      const input = document.querySelector('input[id^="note-title-"]');
      return input instanceof HTMLInputElement && input.value === title;
    },
    [NOTE_FINAL],
    "restored note opens with its title",
  );

  await clickAria(cdp, "Save note as template");
  await waitFor(
    cdp,
    () => {
      const dialog = document.querySelector("dialog[open]");
      return !!dialog && dialog.textContent?.includes("Save as template");
    },
    [],
    "save as template dialog opens",
  );
  await setField(cdp, 'dialog[open] input[id$="-name"]', TEMPLATE_NAME);
  await clickText(cdp, "Save template", "dialog[open]");
  await waitFor(
    cdp,
    async ({ name, title, body, todoTitles }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const template = data.templates.find((item) => item.name === name);
      return (
        !!template &&
        template.builtin === false &&
        template.title === title &&
        template.bodyHtml === body &&
        todoTitles.every((expected) => template.todos.some((todo) => todo.title === expected))
      );
    },
    [
      {
        name: TEMPLATE_NAME,
        title: NOTE_FINAL,
        body: expectedNoteBody,
        todoTitles: [TODO_FINAL, STICKY_TODO],
      },
    ],
    "custom template saved with note content and snapshot todos",
  );
  await waitFor(
    cdp,
    () => document.querySelector("dialog[open]") === null,
    [],
    "template dialog closes",
  );

  await clickAria(cdp, "New note from template");
  await waitFor(
    cdp,
    () => {
      const dialog = document.querySelector("dialog[open]");
      return !!dialog && dialog.textContent?.includes("New note from template");
    },
    [],
    "template picker opens",
  );
  await clickAria(cdp, `Create note from template ${TEMPLATE_NAME}`);
  const created = await waitFor(
    cdp,
    async ({ projectId, title, body, originalId, todoTitles }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find(
        (item) => item.projectId === projectId && item.title === title && item.id !== originalId,
      );
      if (!note) {
        return false;
      }
      const noteTodos = data.todos
        .filter((todo) => todo.noteId === note.id)
        .map((todo) => todo.title);
      const matches = todoTitles.every((expected) => noteTodos.includes(expected));
      return note.bodyHtml === body && matches ? { id: note.id } : false;
    },
    [
      {
        projectId,
        title: NOTE_FINAL,
        body: expectedNoteBody,
        originalId: noteId,
        todoTitles: [TODO_FINAL, STICKY_TODO],
      },
    ],
    "note created from template with note content and template todos",
  );
  assert(created.id !== noteId, "Template note reused the original note id", created);
  await waitFor(
    cdp,
    (title) => {
      const input = document.querySelector('input[id^="note-title-"]');
      return input instanceof HTMLInputElement && input.value === title;
    },
    [NOTE_FINAL],
    "template note opens",
  );

  await waitFor(
    cdp,
    () => document.querySelector("dialog[open]") === null,
    [],
    "template picker closes after creating note",
  );
  await clickAria(cdp, "New note from template");
  await waitFor(
    cdp,
    () => {
      const dialog = document.querySelector("dialog[open]");
      return !!dialog && dialog.textContent?.includes("New note from template");
    },
    [],
    "template picker reopens",
  );
  await clickAria(cdp, `Delete template ${TEMPLATE_NAME}`, "dialog[open]");
  await waitFor(
    cdp,
    () => {
      const dialogs = [...document.querySelectorAll("dialog[open]")];
      const top = dialogs[dialogs.length - 1];
      const button =
        top &&
        [...top.querySelectorAll("button")].find(
          (candidate) =>
            !candidate.disabled &&
            (candidate.textContent ?? "").replace(/\s+/g, " ").trim() === "Delete template",
        );
      if (!button) {
        return false;
      }
      button.click();
      return true;
    },
    [],
    "delete template confirmation",
  );
  await waitFor(
    cdp,
    async (name) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      return !data.templates.some((item) => item.name === name);
    },
    [TEMPLATE_NAME],
    "custom template deleted",
  );
  await clickText(cdp, "Close", "dialog[open]");
  await waitFor(
    cdp,
    () => document.querySelector("dialog[open]") === null,
    [],
    "template picker closes",
  );
  return created.id;
}

async function verifyQuickCapture(cdp, projectId) {
  console.log("[10/11] Verifying quick capture...");
  const existingIds = new Set(
    (await listTargets(PORT))
      .filter((candidate) => candidate.type === "page")
      .map((candidate) => candidate.id),
  );
  await page(cdp, () => {
    void window.__TAURI_INTERNALS__.invoke("open_quick_capture").catch(() => {});
    return true;
  });
  const target = await waitForTarget(
    PORT,
    (candidate) => !existingIds.has(candidate.id),
    "the quick capture window",
  );
  quickCdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await waitFor(
    quickCdp,
    () =>
      document.documentElement.classList.contains("quick-capture-window") &&
      document.querySelector("h1")?.textContent?.trim() === "Quick capture" &&
      !!document.querySelector("#quick-capture-title"),
    [],
    "quick capture form",
    20000,
  );
  await setField(quickCdp, "#quick-capture-project", String(projectId));
  await setField(quickCdp, "#quick-capture-title", QUICK_TITLE);
  await setField(quickCdp, "#quick-capture-todo", QUICK_TODO);
  await clickText(quickCdp, "Save note");
  const saved = await waitFor(
    cdp,
    async ({ targetProjectId, title, todo }) => {
      const data = await window.__TAURI_INTERNALS__.invoke("bootstrap");
      const note = data.notes.find(
        (item) => item.projectId === targetProjectId && item.title === title,
      );
      if (!note) {
        return false;
      }
      const hasTodo = data.todos.some((item) => item.noteId === note.id && item.title === todo);
      return hasTodo ? { id: note.id } : false;
    },
    [{ targetProjectId: projectId, title: QUICK_TITLE, todo: QUICK_TODO }],
    "quick capture note and first todo saved",
  );
  assert(Number.isInteger(saved.id), "Quick capture did not return a note id", saved);
  await waitFor(
    cdp,
    (title) =>
      [...document.querySelectorAll('section[aria-label="Notes"] article h3')].some(
        (node) => node.textContent?.trim() === title,
      ),
    [QUICK_TITLE],
    "quick capture note appears in the notes list",
  );
  await waitFor(
    quickCdp,
    () => {
      const title = document.querySelector("#quick-capture-title");
      return title instanceof HTMLInputElement && title.value === "";
    },
    [],
    "quick capture form clears after save",
  );
  await page(cdp, () => {
    void window.__TAURI_INTERNALS__.invoke("open_quick_capture").catch(() => {});
    return true;
  });
  await waitFor(
    quickCdp,
    (expectedProjectId) => {
      const select = document.querySelector("#quick-capture-project");
      const title = document.querySelector("#quick-capture-title");
      return (
        select instanceof HTMLSelectElement &&
        select.value === String(expectedProjectId) &&
        title instanceof HTMLInputElement &&
        title.value === ""
      );
    },
    [projectId],
    "quick capture remembers the project and resets fields",
  );
  await clickText(quickCdp, "Cancel");
  assertNoConsoleErrors(quickCdp, "Quick capture window");
  quickCdp.close();
  quickCdp = null;
}

async function verifyThemeAccessibilityAndDialogs(cdp) {
  console.log("[11/11] Verifying theme cycling, menu keys, and passphrase dialog...");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        root.classList.contains("dark") &&
        !root.classList.contains("contrast") &&
        root.dataset.lightPalette === "amber" &&
        window.localStorage.getItem("stickydev.theme") === "dark" &&
        window.localStorage.getItem("stickydev.lightPalette") === "amber" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() === "#110e08"
      );
    },
    [],
    "initial dark theme",
  );
  await clickAria(cdp, "Switch to light theme");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        !root.classList.contains("dark") &&
        !root.classList.contains("contrast") &&
        root.style.colorScheme === "light" &&
        window.localStorage.getItem("stickydev.theme") === "light" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() ===
          "#fff8f3" &&
        !!document.querySelector('[aria-label="Switch to high contrast theme"]')
      );
    },
    [],
    "light theme applied",
  );
  await waitFor(
    cdp,
    () => {
      const editor = document.querySelector("#note-content-body");
      const toolbar = document.querySelector(
        'section[aria-labelledby="note-content-heading"] [role="toolbar"][aria-label="Note content formatting"]',
      );
      return (
        editor instanceof HTMLElement &&
        editor.isContentEditable &&
        editor.querySelector("table") instanceof HTMLTableElement &&
        toolbar instanceof HTMLElement
      );
    },
    [],
    "note content editor renders in light theme",
  );
  await clickAria(cdp, "Open settings");
  await waitFor(
    cdp,
    () => {
      const radios = [...document.querySelectorAll('dialog[open] input[type="radio"]')];
      return (
        radios.length === 6 && radios.some((radio) => radio.value === "amber" && radio.checked)
      );
    },
    [],
    "light palette options shown in Settings",
  );
  await clickSelector(cdp, 'dialog[open] input[type="radio"][value="cobalt"]');
  await clickText(cdp, "Save settings", "dialog[open]");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        !root.classList.contains("dark") &&
        !root.classList.contains("contrast") &&
        root.dataset.lightPalette === "cobalt" &&
        window.localStorage.getItem("stickydev.lightPalette") === "cobalt" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() ===
          "#f6f9fe" &&
        !document.querySelector("dialog[open]")
      );
    },
    [],
    "cobalt light palette applied",
  );
  await clickAria(cdp, "Switch to high contrast theme");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        !root.classList.contains("dark") &&
        root.classList.contains("contrast") &&
        root.style.colorScheme === "dark" &&
        root.dataset.lightPalette === "cobalt" &&
        window.localStorage.getItem("stickydev.theme") === "contrast" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() === "#000" &&
        !!document.querySelector('[aria-label="Switch to dark theme"]')
      );
    },
    [],
    "high contrast theme applied",
  );
  await clickAria(cdp, "Switch to dark theme");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        root.classList.contains("dark") &&
        !root.classList.contains("contrast") &&
        root.dataset.lightPalette === "cobalt" &&
        window.localStorage.getItem("stickydev.theme") === "dark" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() ===
          "#110e08" &&
        !!document.querySelector('[aria-label="Switch to light theme"]')
      );
    },
    [],
    "dark theme restored",
  );
  await clickAria(cdp, "Open settings");
  await waitFor(
    cdp,
    () => {
      const radios = [...document.querySelectorAll('dialog[open] input[type="radio"]')];
      return (
        radios.length === 6 && radios.some((radio) => radio.value === "cobalt" && radio.checked)
      );
    },
    [],
    "stored light palette selected in Settings",
  );
  await clickSelector(cdp, 'dialog[open] input[type="radio"][value="amber"]');
  await clickText(cdp, "Save settings", "dialog[open]");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        root.classList.contains("dark") &&
        !root.classList.contains("contrast") &&
        root.dataset.lightPalette === "amber" &&
        window.localStorage.getItem("stickydev.lightPalette") === "amber" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() ===
          "#110e08" &&
        !document.querySelector("dialog[open]")
      );
    },
    [],
    "light palette reset while dark theme stays active",
  );
  await clickAria(cdp, "Switch to light theme");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        !root.classList.contains("dark") &&
        root.dataset.lightPalette === "amber" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() === "#fff8f3"
      );
    },
    [],
    "default amber light palette restored",
  );
  await clickAria(cdp, "Switch to high contrast theme");
  await waitFor(
    cdp,
    () => document.documentElement.classList.contains("contrast"),
    [],
    "high contrast theme applied after palette reset",
  );
  await clickAria(cdp, "Switch to dark theme");
  await waitFor(
    cdp,
    () => {
      const root = document.documentElement;
      return (
        root.classList.contains("dark") &&
        !root.classList.contains("contrast") &&
        window.localStorage.getItem("stickydev.lightPalette") === "amber" &&
        getComputedStyle(root).getPropertyValue("--background").trim().toLowerCase() ===
          "#110e08" &&
        !!document.querySelector('[aria-label="Switch to light theme"]')
      );
    },
    [],
    "dark theme restored after palette reset",
  );

  await clickSelector(cdp, "[data-data-menu] > button");
  await waitFor(
    cdp,
    () => {
      const active = document.activeElement;
      return (
        !!document.querySelector('[role="menu"][aria-label="Data and backups"]') &&
        active?.getAttribute("role") === "menuitem" &&
        (active.textContent ?? "").includes("Archived notes")
      );
    },
    [],
    "Data menu focuses its first item",
  );
  await page(cdp, () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
    return true;
  });
  await waitFor(
    cdp,
    () => (document.activeElement?.textContent ?? "").includes("Recently deleted"),
    [],
    "Data menu ArrowDown moves focus",
  );
  await page(cdp, () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
    );
    return true;
  });
  await waitFor(
    cdp,
    () => (document.activeElement?.textContent ?? "").includes("Open data folder"),
    [],
    "Data menu End moves to the last item",
  );
  await page(cdp, () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
    );
    return true;
  });
  await waitFor(
    cdp,
    () => (document.activeElement?.textContent ?? "").includes("Archived notes"),
    [],
    "Data menu Home returns to the first item",
  );
  await page(cdp, () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    return true;
  });
  await waitFor(
    cdp,
    () =>
      !document.querySelector('[role="menu"][aria-label="Data and backups"]') &&
      document.activeElement === document.querySelector("[data-data-menu] > button"),
    [],
    "Data menu Escape closes and returns focus to the trigger",
  );

  await clickSelector(cdp, "[data-data-menu] > button");
  await clickText(cdp, "Export encrypted backup…", '[role="menu"][aria-label="Data and backups"]');
  await waitFor(
    cdp,
    () => {
      const dialog = document.querySelector("dialog[open]");
      const active = document.activeElement;
      return (
        !!dialog &&
        (dialog.textContent ?? "").includes("Encrypt backup with a passphrase") &&
        active instanceof HTMLInputElement &&
        active.type === "password"
      );
    },
    [],
    "passphrase dialog opens with its field focused",
  );
  await setField(cdp, 'dialog[open] input[id$="-passphrase"]', "short");
  await setField(cdp, 'dialog[open] input[id$="-confirm"]', "short");
  await clickText(cdp, "Choose save location", "dialog[open]");
  await waitFor(
    cdp,
    () => {
      const alert = document.querySelector('dialog[open] [role="alert"]');
      return !!alert && (alert.textContent ?? "").includes("at least 8 characters");
    },
    [],
    "short passphrase validation shown",
  );
  await setField(cdp, 'dialog[open] input[id$="-passphrase"]', "correct horse battery");
  await setField(cdp, 'dialog[open] input[id$="-confirm"]', "different passphrase");
  await clickText(cdp, "Choose save location", "dialog[open]");
  await waitFor(
    cdp,
    () => {
      const alert = document.querySelector('dialog[open] [role="alert"]');
      return !!alert && (alert.textContent ?? "").includes("do not match");
    },
    [],
    "mismatched passphrase validation shown",
  );
  await clickText(cdp, "Cancel", "dialog[open]");
  await waitFor(
    cdp,
    () =>
      !document.querySelector("dialog[open]") &&
      document.activeElement === document.querySelector("[data-data-menu] > button"),
    [],
    "passphrase dialog closes and returns focus to the Data trigger",
  );
  const stnPath = path.join(WORK_DIR, "e2e-backup.stn");
  const stnResult = await page(
    cdp,
    async (target) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      let missingError = "";
      try {
        await invoke("export_backup", { path: target, passphrase: null });
      } catch (error) {
        missingError = String(error);
      }
      const summary = await invoke("export_backup", {
        path: target,
        passphrase: "correct horse battery",
      });
      const encrypted = await invoke("backup_is_encrypted", { path: target });
      const inspected = await invoke("inspect_backup", {
        path: target,
        passphrase: "correct horse battery",
      });
      let wrongError = "";
      try {
        await invoke("inspect_backup", { path: target, passphrase: "wrong passphrase" });
      } catch (error) {
        wrongError = String(error);
      }
      return { missingError, summary, encrypted, inspected, wrongError };
    },
    stnPath,
  );
  assert(
    stnResult.missingError.includes("Enter a passphrase to encrypt the backup"),
    "Encrypted .stn export should reject a missing passphrase.",
    stnResult,
  );
  assert(stnResult.encrypted === true, "Exported .stn backup should be encrypted.", stnResult);
  assert(
    JSON.stringify(stnResult.summary) === JSON.stringify(stnResult.inspected),
    "Encrypted .stn summary should match after decryption.",
    stnResult,
  );
  assert(
    stnResult.wrongError.includes("Could not decrypt"),
    "Wrong passphrase should fail to decrypt the .stn backup.",
    stnResult,
  );
  const stnBytes = fs.readFileSync(stnPath);
  assert(
    stnBytes.length > 0 &&
      stnBytes[0] !== 0x7b &&
      !stnBytes.toString("utf8").includes("E2E Project"),
    "Exported .stn backup should not contain plain JSON data.",
  );
  fs.rmSync(stnPath, { force: true });
}

async function run() {
  assert(
    fs.existsSync(EXE),
    `StickyDev executable not found at ${EXE}. Run "npm run tauri build -- --no-bundle" first or set STICKYDEV_E2E_EXE.`,
  );
  PORT = await getFreePort();
  isolateAppData();
  await launchApp();
  await verifySettingsUpdateStatus(mainCdp);
  const projectId = await createAndEditProject(mainCdp);
  const note = await createAndEditNote(mainCdp);
  const noteId = note.id;
  await verifyItemTabs(mainCdp);
  const todoId = await createAndEditTodo(mainCdp, noteId);
  await verifyLinkBlocking(mainCdp);
  const commandId = await verifyTrustAndTerminal(mainCdp, noteId);
  const stickyTodoId = await verifyStickySync(mainCdp, noteId);
  await verifyDeleteAndRestore(
    mainCdp,
    projectId,
    noteId,
    todoId,
    stickyTodoId,
    commandId,
    note.body,
  );
  await verifyArchiveAndTemplates(mainCdp, projectId, noteId, note.body);
  await verifyQuickCapture(mainCdp, projectId);
  await verifyThemeAccessibilityAndDialogs(mainCdp);
  assertNoConsoleErrors(mainCdp, "Main window");
  console.log("All end-to-end checks passed.");
}

let exitCode = 0;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    console.error(`Received ${signal}; cleaning up...`);
    void cleanup().finally(() => {
      process.exit(130);
    });
  });
}

try {
  await run();
} catch (error) {
  exitCode = 1;
  console.error(`\nE2E FAILED: ${error?.stack ?? error}`);
} finally {
  await cleanup();
}
if (cleanupErrors > 0) {
  exitCode = 1;
  console.error(`E2E cleanup reported ${cleanupErrors} error(s).`);
}
if (exitCode === 0) {
  console.log("E2E_OK");
}
process.exit(exitCode);
