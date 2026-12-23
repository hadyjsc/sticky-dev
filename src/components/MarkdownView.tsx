import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";

import { openAllowedLink } from "../lib/links";
import { renderMarkdown } from "../lib/markdown";
import { showNotice } from "../lib/notice";
import type { Theme } from "../types";

interface RenderedMarkdown {
  source: string;
  theme: Theme;
  html: string;
}

interface MarkdownViewProps {
  source: string;
  theme: Theme;
  className?: string;
}

export function MarkdownView({ source, theme, className = "" }: MarkdownViewProps) {
  const [rendered, setRendered] = useState<RenderedMarkdown | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    renderMarkdown(source, theme)
      .then((html) => {
        if (!cancelled) {
          setRendered({ source, theme, html });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source, theme]);

  const html =
    rendered && rendered.source === source && rendered.theme === theme ? rendered.html : null;
  const resolvedHtml = failed ? null : html;

  function handleLinkActivation(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const anchor = target.closest("a");
    if (!anchor) {
      return;
    }
    event.preventDefault();
    const href = anchor.getAttribute("href") ?? "";
    void openAllowedLink(href).then((error) => {
      if (error) {
        showNotice(error, 4200);
      }
    });
  }

  return (
    <div
      className={`markdown-body ${className}`}
      onClick={handleLinkActivation}
      onAuxClick={handleLinkActivation}
    >
      {resolvedHtml !== null ? (
        <div dangerouslySetInnerHTML={{ __html: resolvedHtml }} />
      ) : (
        <p className="whitespace-pre-wrap">{source}</p>
      )}
    </div>
  );
}
