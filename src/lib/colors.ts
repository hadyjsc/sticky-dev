import type { ColorName, LightPalette } from "../types";

export const NOTE_BG: Record<ColorName, string> = {
  amber: "bg-note-amber",
  sage: "bg-note-sage",
  cobalt: "bg-note-cobalt",
  rose: "bg-note-rose",
  violet: "bg-note-violet",
  slate: "bg-note-slate",
};

export const DOT_BG: Record<ColorName, string> = {
  amber: "bg-dot-amber",
  sage: "bg-dot-sage",
  cobalt: "bg-dot-cobalt",
  rose: "bg-dot-rose",
  violet: "bg-dot-violet",
  slate: "bg-dot-slate",
};

export const LIGHT_PALETTE_PREVIEW: Record<
  LightPalette,
  { background: string; surface: string; primary: string }
> = {
  amber: { background: "#fff8f3", surface: "#f9ecdd", primary: "#7b591c" },
  sage: { background: "#f6fbf6", surface: "#e1f0e2", primary: "#1f6b3a" },
  cobalt: { background: "#f6f9fe", surface: "#deecfb", primary: "#1d4f91" },
  rose: { background: "#fff7f9", surface: "#f9e0e6", primary: "#a32c52" },
  violet: { background: "#faf7fe", surface: "#e8defb", primary: "#5b3a9a" },
  slate: { background: "#f8fafc", surface: "#e4eaf0", primary: "#2f5a78" },
};
