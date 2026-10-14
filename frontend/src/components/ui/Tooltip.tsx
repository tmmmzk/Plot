import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from "react";
import { createPortal } from "react-dom";

import { cx } from "../../lib/cx";
import styles from "./ui.module.css";

export type TooltipTriggerProps = {
  "aria-describedby"?: string;
  onBlur: () => void;
  onClick?: () => void;
  onFocus: (event: { currentTarget: EventTarget | null }) => void;
  onPointerDown: (event?: { pointerType: string }) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  ref: (element: HTMLElement | null) => void;
};

type TooltipPosition = {
  left: number;
  top: number;
};

type TooltipPhase = "closed" | "open" | "closing";

const viewportMargin = 10;
const anchorGap = 8;

// Supplemental information on hover/focus. Keep essential information in visible UI or accessible labels too.
export function Tooltip({
  announce = true,
  children,
  content,
  disabled = false,
  toggleOnTouch = false
}: {
  announce?: boolean;
  children: (props: TooltipTriggerProps) => ReactNode;
  content: ReactNode;
  disabled?: boolean;
  toggleOnTouch?: boolean;
}) {
  const tooltipId = useId();
  const anchorRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const pointerInsideTriggerRef = useRef(false);
  const pointerInsideTooltipRef = useRef(false);
  const focusInsideRef = useRef(false);
  const dismissedRef = useRef(false);
  const pinnedRef = useRef(false);
  const touchActivationRef = useRef(false);
  const [phase, setPhase] = useState<TooltipPhase>("closed");
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
    openTimerRef.current = null;
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  const finishHide = useCallback(() => {
    setPhase("closed");
    setPosition(null);
  }, []);

  const hide = useCallback((dismiss = false) => {
    pinnedRef.current = false;
    clearOpenTimer();
    clearCloseTimer();
    if (dismiss) dismissedRef.current = true;
    pointerInsideTooltipRef.current = false;
    if (phase === "closed") {
      setPosition(null);
      return;
    }
    setPhase("closing");
  }, [clearCloseTimer, clearOpenTimer, phase]);

  const requestOpen = useCallback((immediate = false) => {
    if (disabled || dismissedRef.current) return;
    clearCloseTimer();
    if (phase === "open") return;
    if (immediate || phase === "closing") {
      clearOpenTimer();
      setPhase("open");
      return;
    }
    if (openTimerRef.current !== null) return;
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setPhase("open");
    }, 300);
  }, [clearCloseTimer, clearOpenTimer, disabled, phase]);

  const requestClose = useCallback(() => {
    clearOpenTimer();
    if (pinnedRef.current || pointerInsideTriggerRef.current || pointerInsideTooltipRef.current || focusInsideRef.current) return;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => hide(), 100);
  }, [clearCloseTimer, clearOpenTimer, hide]);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    const tooltip = tooltipRef.current;
    if (!anchor || !tooltip) return;

    const anchorRect = anchor.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const left = Math.min(
      window.innerWidth - tooltipRect.width - viewportMargin,
      Math.max(viewportMargin, anchorRect.left + (anchorRect.width - tooltipRect.width) / 2)
    );
    const topPosition = anchorRect.top - tooltipRect.height - anchorGap;
    const bottomPosition = anchorRect.bottom + anchorGap;
    const topFits = topPosition >= viewportMargin;
    const bottomFits = bottomPosition + tooltipRect.height <= window.innerHeight - viewportMargin;
    const top = topFits || !bottomFits
      ? topPosition
      : bottomPosition;
    setPosition({
      left,
      top: Math.max(viewportMargin, Math.min(top, window.innerHeight - tooltipRect.height - viewportMargin))
    });
  }, []);

  useLayoutEffect(() => {
    if (phase === "open") updatePosition();
  }, [phase, updatePosition]);

  useEffect(() => {
    if (phase !== "open") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide(true);
    };
    const onOutsidePointerDown = (event: PointerEvent) => {
      if (!toggleOnTouch) return;
      const target = event.target as Node | null;
      if (target && !anchorRef.current?.contains(target) && !tooltipRef.current?.contains(target)) hide(true);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onOutsidePointerDown, true);
    window.addEventListener("resize", updatePosition);
    document.addEventListener("scroll", updatePosition, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
    if (anchorRef.current) observer?.observe(anchorRef.current);
    if (tooltipRef.current) observer?.observe(tooltipRef.current);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
      window.removeEventListener("resize", updatePosition);
      document.removeEventListener("scroll", updatePosition, true);
      observer?.disconnect();
    };
  }, [hide, phase, toggleOnTouch, updatePosition]);

  useEffect(() => {
    if (disabled) hide();
  }, [disabled, hide]);

  useEffect(() => () => {
    clearOpenTimer();
    clearCloseTimer();
  }, [clearCloseTimer, clearOpenTimer]);

  const setAnchor = useCallback((element: HTMLElement | null) => {
    anchorRef.current = element;
  }, []);

  const onFocus = useCallback((event: { currentTarget: EventTarget | null }) => {
    if (!(event.currentTarget as HTMLElement | null)?.matches(":focus-visible")) return;
    focusInsideRef.current = true;
    dismissedRef.current = false;
    requestOpen(true);
  }, [requestOpen]);

  const onBlur = useCallback(() => {
    pinnedRef.current = false;
    focusInsideRef.current = false;
    dismissedRef.current = false;
    requestClose();
  }, [requestClose]);

  const onPointerDown = useCallback((event?: { pointerType: string }) => {
    focusInsideRef.current = false;
    touchActivationRef.current = toggleOnTouch && event?.pointerType === "touch";
    if (toggleOnTouch) return;
    hide(true);
  }, [hide, toggleOnTouch]);

  const triggerProps: TooltipTriggerProps = {
    "aria-describedby": announce && phase === "open" ? tooltipId : undefined,
    ref: setAnchor,
    onPointerDown,
    onClick: toggleOnTouch ? () => {
      const touchActivation = touchActivationRef.current;
      touchActivationRef.current = false;
      if (disabled || !touchActivation) return;
      if (pinnedRef.current) {
        hide(true);
      } else {
        dismissedRef.current = false;
        pinnedRef.current = true;
        requestOpen(true);
      }
    } : undefined,
    onPointerEnter: (event) => {
      if (event.pointerType === "touch") return;
      pointerInsideTriggerRef.current = true;
      dismissedRef.current = false;
      requestOpen();
    },
    onPointerLeave: () => {
      pointerInsideTriggerRef.current = false;
      dismissedRef.current = false;
      requestClose();
    },
    onFocus,
    onBlur,
    onKeyDown: (event) => {
      touchActivationRef.current = false;
      if (event.key === "Escape") hide(true);
    }
  };

  return (
    <>
      {children(triggerProps)}
      {phase !== "closed" && createPortal(
        <div
          className={cx(styles.tooltip, phase === "closing" && styles.isClosing)}
          id={tooltipId}
          ref={tooltipRef}
          role="tooltip"
          style={{
            left: position?.left ?? 0,
            top: position?.top ?? 0,
            visibility: position ? "visible" : "hidden"
          }}
          onPointerEnter={() => {
            pointerInsideTooltipRef.current = true;
            clearCloseTimer();
            requestOpen(true);
          }}
          onPointerLeave={() => {
            pointerInsideTooltipRef.current = false;
            requestClose();
          }}
          onAnimationEnd={(event) => {
            if (event.currentTarget === event.target && phase === "closing") finishHide();
          }}
        >
          {content}
        </div>,
        document.body
      )}
    </>
  );
}
