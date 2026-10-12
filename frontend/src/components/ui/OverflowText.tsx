import {
  type CSSProperties,
  type ElementType,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from "react";

import { Tooltip, type TooltipTriggerProps } from "./Tooltip";
import styles from "./ui.module.css";

const focusableAncestorSelector = "button, a[href], [tabindex]:not([tabindex='-1'])";

type OverflowTextProps = Omit<HTMLAttributes<HTMLElement>, "children"> & {
  as?: "span" | "strong" | "em" | "small" | "p" | "div";
  children: ReactNode;
  focusParent?: boolean;
  lines?: number;
  // Plain-text equivalent of children, including any icon meaning. Extra details belong in Tooltip.
  tooltip: string;
};

export function OverflowText({
  as = "span",
  children,
  className,
  focusParent = false,
  lines = 1,
  style,
  tooltip,
  ...props
}: OverflowTextProps) {
  const [overflowed, setOverflowed] = useState(false);

  return (
    <Tooltip announce={false} content={tooltip} disabled={!overflowed}>
      {(triggerProps) => (
        <OverflowTextElement
          {...props}
          as={as}
          className={className}
          focusParent={focusParent}
          lines={lines}
          style={style}
          triggerProps={triggerProps}
          onOverflowChange={setOverflowed}
        >
          {children}
        </OverflowTextElement>
      )}
    </Tooltip>
  );
}

function OverflowTextElement({
  as,
  children,
  className,
  focusParent,
  lines,
  onOverflowChange,
  style,
  triggerProps,
  ...props
}: Omit<OverflowTextProps, "as" | "focusParent" | "lines" | "tooltip"> & {
  as: NonNullable<OverflowTextProps["as"]>;
  focusParent: boolean;
  lines: number;
  onOverflowChange: (overflowed: boolean) => void;
  triggerProps: TooltipTriggerProps;
}) {
  const elementRef = useRef<HTMLElement | null>(null);
  const { ref: triggerRef, onFocus, onBlur, onPointerDown } = triggerProps;
  const Component = as as ElementType;
  const measure = useCallback(() => {
    const element = elementRef.current;
    if (!element) return;
    const horizontallyClipped = element.scrollWidth > element.clientWidth + 1;
    const verticallyClipped = element.scrollHeight > element.clientHeight + 1;
    onOverflowChange(lines > 1 ? verticallyClipped : horizontallyClipped);
  }, [lines, onOverflowChange]);

  const setRef = useCallback((element: HTMLElement | null) => {
    elementRef.current = element;
    triggerRef(element);
  }, [triggerRef]);

  useLayoutEffect(measure, [children, measure]);

  useEffect(() => {
    const element = elementRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => {
    const element = elementRef.current;
    const focusParentElement = focusParent
      ? element?.closest<HTMLElement>(focusableAncestorSelector)
      : null;
    if (!focusParentElement || focusParentElement === element) return;

    focusParentElement.addEventListener("focus", onFocus);
    focusParentElement.addEventListener("blur", onBlur);
    focusParentElement.addEventListener("pointerdown", onPointerDown);
    return () => {
      focusParentElement.removeEventListener("focus", onFocus);
      focusParentElement.removeEventListener("blur", onBlur);
      focusParentElement.removeEventListener("pointerdown", onPointerDown);
    };
  }, [focusParent, onFocus, onBlur, onPointerDown]);

  const lineStyle = lines > 1
    ? {
        "--overflow-text-lines": lines,
        ...style
      } as CSSProperties
    : style;

  return (
    <Component
      {...props}
      aria-describedby={[props["aria-describedby"], triggerProps["aria-describedby"]].filter(Boolean).join(" ") || undefined}
      className={[styles.overflowText, lines > 1 && styles.isMultiline, className].filter(Boolean).join(" ")}
      ref={setRef}
      style={lineStyle}
      onBlur={(event: React.FocusEvent<HTMLElement>) => {
        props.onBlur?.(event);
        onBlur();
      }}
      onFocus={(event: React.FocusEvent<HTMLElement>) => {
        props.onFocus?.(event);
        onFocus(event);
      }}
      onPointerDown={(event: React.PointerEvent<HTMLElement>) => {
        props.onPointerDown?.(event);
        onPointerDown();
      }}
      onKeyDown={(event: React.KeyboardEvent<HTMLElement>) => {
        props.onKeyDown?.(event);
        triggerProps.onKeyDown(event);
      }}
      onPointerEnter={(event: React.PointerEvent<HTMLElement>) => {
        props.onPointerEnter?.(event);
        triggerProps.onPointerEnter(event);
      }}
      onPointerLeave={(event: React.PointerEvent<HTMLElement>) => {
        props.onPointerLeave?.(event);
        triggerProps.onPointerLeave(event);
      }}
    >
      {children}
    </Component>
  );
}
