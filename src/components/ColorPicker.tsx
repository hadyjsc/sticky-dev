import { DOT_BG } from "../lib/colors";
import { COLOR_LABELS, COLOR_NAMES, type ColorName } from "../types";

interface ColorPickerProps {
  value: ColorName;
  onChange: (color: ColorName) => void;
  groupLabel: string;
  size?: "sm" | "md";
  offsetClass?: string;
}

export function ColorPicker({
  value,
  onChange,
  groupLabel,
  size = "sm",
  offsetClass = "ring-offset-surface-container-low",
}: ColorPickerProps) {
  return (
    <div
      role="group"
      aria-label={groupLabel}
      className={size === "sm" ? "flex items-center gap-0.5" : "flex items-center gap-xs"}
    >
      {COLOR_NAMES.map((color) => {
        const selected = color === value;
        const dotSize = size === "sm" ? "h-3 w-3" : "h-4 w-4";
        const hitSize = size === "sm" ? "h-5 w-5" : "h-6 w-6";
        return (
          <button
            key={color}
            type="button"
            aria-label={`Use ${COLOR_LABELS[color]} color`}
            aria-pressed={selected}
            title={COLOR_LABELS[color]}
            onClick={() => onChange(color)}
            className={`inline-flex ${hitSize} items-center justify-center rounded-full`}
          >
            <span
              aria-hidden="true"
              className={`${dotSize} rounded-full ${DOT_BG[color]} ${
                selected
                  ? `ring-2 ring-primary ring-offset-2 ${offsetClass}`
                  : "ring-1 ring-outline-variant"
              }`}
            />
          </button>
        );
      })}
    </div>
  );
}
