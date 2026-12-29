import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";

import "@fontsource/wix-madefor-display/600.css";
import "@fontsource/wix-madefor-display/700.css";
import "@fontsource/instrument-sans/400.css";
import "@fontsource/instrument-sans/500.css";
import "@fontsource/instrument-sans/600.css";
import "@fontsource/source-code-pro/400.css";
import "@fontsource/source-code-pro/400-italic.css";
import "@fontsource/source-code-pro/500.css";
import "@fontsource/source-code-pro/600.css";
import "@fontsource-variable/material-symbols-outlined/fill.css";
import "@xterm/xterm/css/xterm.css";
import "./styles/index.css";

import App from "./App";
import { CommandRunBridge } from "./components/CommandRunBridge";
import QuickCaptureApp from "./components/QuickCaptureApp";
import StickyApp from "./components/StickyApp";
import { disableContextMenu } from "./lib/contextMenu";
import { TerminalProvider } from "./state/terminal";
import { ThemeProvider } from "./state/theme";
import { WorkspaceProvider } from "./state/workspace";

disableContextMenu();

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root element missing from index.html");
}

function currentWindowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

const windowLabel = currentWindowLabel();
const isStickyWindow = windowLabel.startsWith("sticky-");
const isQuickCapture = windowLabel === "quick-capture";
if (isStickyWindow) {
  document.documentElement.classList.add("sticky-window");
}
if (isQuickCapture) {
  document.documentElement.classList.add("quick-capture-window");
}

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <WorkspaceProvider>
        {isQuickCapture ? (
          <QuickCaptureApp />
        ) : isStickyWindow ? (
          <StickyApp />
        ) : (
          <TerminalProvider>
            <CommandRunBridge />
            <App />
          </TerminalProvider>
        )}
      </WorkspaceProvider>
    </ThemeProvider>
  </StrictMode>,
);
