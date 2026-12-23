const COPY_FAILED = "Could not copy to the clipboard. Select the text and copy it manually.";

export async function copyText(text: string): Promise<string | null> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return null;
    }
  } catch {
    // Fall back to a temporary selection when the async clipboard API is unavailable.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand("copy") ? null : COPY_FAILED;
  } catch {
    return COPY_FAILED;
  } finally {
    area.remove();
  }
}
