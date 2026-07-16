import type { ReactNode } from "react";

export function SegmentedControl<T extends string>({
  ariaLabel,
  className = "",
  onChange,
  options,
  value
}: {
  ariaLabel: string;
  className?: string;
  onChange: (value: T) => void;
  options: Array<{ label: ReactNode; value: T }>;
  value: T;
}) {
  return (
    <div aria-label={ariaLabel} className={`segmentedControl${className ? ` ${className}` : ""}`} role="group">
      {options.map((option) => (
        <button
          aria-pressed={value === option.value}
          key={option.value}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
