import { type FocusEvent, type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";

import { cx } from "../../lib/cx";
import styles from "./popover.module.css";

/**
 * A popover under the button that opens it. It mounts first and opens a frame later, then closes
 * before it unmounts, so it can move both ways. A press outside (for a touch, a tap) or focus moving elsewhere closes it;
 * `onClose` runs on every close, for whatever the card showed only while it was open.
 */
export function usePopover(onClose?: () => void) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // The click block a press outside leaves behind. It outlasts the popover's opening, so it is lifted when the
  // popover itself goes, not when it closes.
  const releaseBlockRef = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseBlockRef.current?.(), []);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    onCloseRef.current?.();
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!mounted) return;
    const frame = window.requestAnimationFrame(() => setOpen(true));
    return () => window.cancelAnimationFrame(frame);
  }, [mounted]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      // A touch may be the start of a scroll, which leaves the popover open; it closes once the touch ends in a tap.
      const touch = event.pointerType === "touch";
      if (!touch) close(false);
      // That press only closes the popover: the click it ends in would also press what lies there, such as the
      // record button, so that click is dropped. Only a primary press ends in a click, and the block lasts for that
      // press alone: once it is let go and its click has come, or it is cancelled, the next click goes through.
      // A scroll cancels its touch, so no click comes and the popover stays.
      if (event.button !== 0) return;
      releaseBlockRef.current?.();
      let timer: number | undefined;
      const drop = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
        if (touch) close(false);
      };
      const release = () => {
        window.clearTimeout(timer);
        document.removeEventListener("click", drop, { capture: true });
        document.removeEventListener("pointerup", releaseAfterClick, { capture: true });
        document.removeEventListener("pointercancel", release, { capture: true });
        if (releaseBlockRef.current === release) releaseBlockRef.current = null;
      };
      // A touch's click can come a moment after the finger lifts, so the block outlasts the release briefly.
      const releaseAfterClick = (up: PointerEvent) => {
        if (up.pointerId === event.pointerId) timer = window.setTimeout(release, 100);
      };
      document.addEventListener("click", drop, { capture: true, once: true });
      document.addEventListener("pointerup", releaseAfterClick, { capture: true });
      document.addEventListener("pointercancel", release, { capture: true });
      releaseBlockRef.current = release;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [close, open]);

  const toggle = () => {
    if (open) {
      close(false);
      return;
    }
    // The closing motion can end just before this press with neither drawn yet, so `mounted` here can be out of date.
    setMounted(true);
    if (mounted) setOpen(true);
  };

  return {
    mounted,
    root: {
      ref: rootRef,
      onBlur: (event: FocusEvent<HTMLElement>) => {
        // Only focus that lands elsewhere closes it. A click on a button that takes no focus, as in Safari,
        // leaves no target, and the pointer handler already closes it for clicks outside.
        const next = event.relatedTarget;
        if (open && next && !event.currentTarget.contains(next)) close(false);
      }
    },
    button: {
      "aria-controls": mounted ? id : undefined,
      "aria-expanded": open,
      "aria-haspopup": "dialog" as const,
      ref: buttonRef,
      type: "button" as const,
      onClick: toggle
    },
    /** What the popover itself takes; see `Popover`. */
    panel: { id, open, onClose: close, onClosed: () => setMounted(false) }
  };
}

export type PopoverPanel = ReturnType<typeof usePopover>["panel"];

/**
 * The popover itself, which `className` places: a dialog that Esc closes, unless `closeDisabled`, and that leaves the page once
 * its closing motion ends. `onClose(false)` keeps focus where the person moved it; `onClose(true)` returns it to the card.
 */
export function Popover({ busy, children, className, closeDisabled = false, label, panel, panelRef, tabIndex }: {
  busy?: boolean;
  children: ReactNode;
  className?: string;
  closeDisabled?: boolean;
  label: string;
  panel: PopoverPanel;
  panelRef?: Ref<HTMLDivElement>;
  tabIndex?: number;
}) {
  return (
    <div
      aria-busy={busy || undefined}
      aria-hidden={!panel.open}
      aria-label={label}
      // While it opens and closes it stays on the page; inert, none of it takes focus or clicks then.
      inert={!panel.open}
      className={cx(styles.popover, className, panel.open && styles.open)}
      id={panel.id}
      ref={panelRef}
      role="dialog"
      tabIndex={tabIndex}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || closeDisabled) return;
        event.preventDefault();
        panel.onClose(true);
      }}
      onTransitionEnd={(event) => {
        if (!panel.open && event.currentTarget === event.target && event.propertyName === "transform") panel.onClosed();
      }}
    >
      {children}
    </div>
  );
}
