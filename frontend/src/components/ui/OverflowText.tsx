import {
  type CSSProperties,
  type ElementType,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef
} from "react";

import { Tooltip, type TooltipTriggerProps } from "./Tooltip";
import { isClipped } from "./useClipped";
import { cx } from "../../lib/cx";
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
  const elementRef = useRef<HTMLElement | null>(null);
  // Whether the text is cut off is read only when the tooltip would open, so a long list of these draws without a
  // layout read for each. It changes with the shown text too, so an open tooltip asks again when only that changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const canOpen = useCallback(() => isClipped(elementRef.current, lines), [children, lines]);

  return (
    <Tooltip announce={false} canOpen={canOpen} content={tooltip}>
      {(triggerProps) => (
        <OverflowTextElement
          {...props}
          as={as}
          className={className}
          elementRef={elementRef}
          focusParent={focusParent}
          lines={lines}
          style={style}
          triggerProps={triggerProps}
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
  elementRef,
  focusParent,
  lines,
  style,
  triggerProps,
  ...props
}: Omit<OverflowTextProps, "as" | "focusParent" | "lines" | "tooltip"> & {
  as: NonNullable<OverflowTextProps["as"]>;
  elementRef: RefObject<HTMLElement | null>;
  focusParent: boolean;
  lines: number;
  triggerProps: TooltipTriggerProps;
}) {
  const { ref: triggerRef, onFocus, onBlur, onPointerDown } = triggerProps;
  const Component = as as ElementType;

  const setRef = useCallback((element: HTMLElement | null) => {
    elementRef.current = element;
    triggerRef(element);
  }, [elementRef, triggerRef]);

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
  }, [elementRef, focusParent, onFocus, onBlur, onPointerDown]);

  const lineStyle = lines > 1
    ? {
        "--overflow-text-lines": lines,
        ...style
      } as CSSProperties
    : style;

  return (
    <Component
      {...props}
      aria-describedby={cx(props["aria-describedby"], triggerProps["aria-describedby"]) || undefined}
      className={cx(styles.overflowText, lines > 1 && styles.isMultiline, className)}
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
