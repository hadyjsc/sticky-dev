export function disableContextMenu(target: Document | HTMLElement = document): () => void {
  const listener = (event: Event) => {
    event.preventDefault();
  };
  target.addEventListener("contextmenu", listener, true);
  return () => target.removeEventListener("contextmenu", listener, true);
}
