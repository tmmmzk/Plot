import type { CSSProperties, ReactNode } from "react";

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
  const activeIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const style = {
    "--segmented-count": Math.max(options.length, 1),
    "--segmented-index": activeIndex
  } as CSSProperties;

  return (
    <div aria-label={ariaLabel} className={`segmentedControl${className ? ` ${className}` : ""}`} role="group" style={style}>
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
