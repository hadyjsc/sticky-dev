import { openExternalLink } from "./api";

export const BLOCKED_LINK_MESSAGE = "Blocked link. Only http, https, and mailto links can open.";

export function isAllowedExternalUrl(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 4096) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname.length > 0;
    }
    if (parsed.protocol === "mailto:") {
      return parsed.pathname.length > 0;
    }
    return false;
  } catch {
    return false;
  }
}

export async function openAllowedLink(input: string): Promise<string | null> {
  if (!isAllowedExternalUrl(input)) {
    return BLOCKED_LINK_MESSAGE;
  }
  try {
    await openExternalLink(input.trim());
    return null;
  } catch (error) {
    return error instanceof Error && error.message.length > 0
      ? error.message
      : typeof error === "string" && error.length > 0
        ? error
        : "Could not open the link.";
  }
}
