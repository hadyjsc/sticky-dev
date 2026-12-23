interface StickyVisibilityToggleProps {
  visible: boolean;
  itemName: string;
  onToggle: () => void;
  disabled?: boolean;
}

export function StickyVisibilityToggle({
  visible,
  itemName,
  onToggle,
  disabled = false,
}: StickyVisibilityToggleProps) {
  const label = visible
    ? `Hide ${itemName} from floating sticky`
    : `Show ${itemName} on floating sticky`;
  return (
    <button
      type="button"
      className={`icon-btn shrink-0 ${visible ? "text-primary hover:text-primary" : ""}`}
      onClick={onToggle}
      aria-pressed={visible}
      aria-label={label}
      title={
        visible ? "Shown on floating sticky. Hide item." : "Hidden from floating sticky. Show item."
      }
      disabled={disabled}
    >
      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
        {visible ? "visibility" : "visibility_off"}
      </span>
    </button>
  );
}
