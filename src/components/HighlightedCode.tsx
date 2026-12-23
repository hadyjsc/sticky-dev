import { useEffect, useState } from "react";

import { highlightCode, plainCode } from "../lib/highlight";
import type { Theme } from "../types";

interface HighlightedCodeProps {
  code: string;
  language: string;
  theme: Theme;
  className?: string;
}

export function HighlightedCode({
  code,
  language,
  theme,
  className = "code-scroll rounded-md border border-outline-variant bg-surface-container-lowest",
}: HighlightedCodeProps) {
  const [rendered, setRendered] = useState<{
    code: string;
    language: string;
    theme: Theme;
    html: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    highlightCode(code, language, theme)
      .then((html) => {
        if (!cancelled) {
          setRendered({ code, language, theme, html });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRendered({ code, language, theme, html: plainCode(code) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, language, theme]);

  const matches =
    rendered !== null &&
    rendered.code === code &&
    rendered.language === language &&
    rendered.theme === theme;
  const html = matches ? rendered.html : plainCode(code);

  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
