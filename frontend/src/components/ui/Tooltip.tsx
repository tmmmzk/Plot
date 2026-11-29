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
import { type TooltipPosition, tooltipPosition } from "./tooltipPosition";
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

type TooltipPhase = "closed" | "open" | "closing";

// Supplemental information on hover/focus. Keep essential information in visible UI or accessible labels too.
// `canOpen` is asked when the tooltip is about to open and while it is open, for a condition that costs a layout read
// to know, such as whether text is cut off; asking it then rather than on every render keeps long lists cheap to draw.
export function Tooltip({
  announce = true,
  canOpen,
  children,
  content,
  disabled = false,
  toggleOnTouch = false
}: {
  announce?: boolean;
  canOpen?: () => boolean;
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

  const allowed = useCallback(() => !canOpen || canOpen(), [canOpen]);

  const requestOpen = useCallback((immediate = false) => {
    if (disabled || dismissedRef.current) return;
    clearCloseTimer();
    if (phase === "open") return;
    if (immediate || phase === "closing") {
      clearOpenTimer();
      if (allowed()) setPhase("open");
      return;
    }
    if (openTimerRef.current !== null) return;
    // A pointer passing over is gone before the delay ends, so `canOpen` is asked only once it does.
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      if (allowed()) setPhase("open");
    }, 300);
  }, [allowed, clearCloseTimer, clearOpenTimer, disabled, phase]);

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

    setPosition(tooltipPosition(anchor.getBoundingClientRect(), tooltip.getBoundingClientRect()));
  }, []);

  // An open tooltip whose condition no longer holds, such as text that now fits, closes; otherwise it follows its anchor.
  const recheck = useCallback(() => {
    if (allowed()) updatePosition();
    else hide();
  }, [allowed, hide, updatePosition]);

  // Asked again when the content or the condition changes too, which need not change the anchor's size.
  useLayoutEffect(() => {
    if (phase === "open") recheck();
  }, [content, phase, recheck]);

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
    window.addEventListener("resize", recheck);
    document.addEventListener("scroll", updatePosition, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(recheck);
    if (anchorRef.current) observer?.observe(anchorRef.current);
    if (tooltipRef.current) observer?.observe(tooltipRef.current);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
      window.removeEventListener("resize", recheck);
      document.removeEventListener("scroll", updatePosition, true);
      observer?.disconnect();
    };
  }, [hide, phase, recheck, toggleOnTouch, updatePosition]);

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
      } else if (allowed()) {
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
