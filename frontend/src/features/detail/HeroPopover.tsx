import { type FocusEvent, type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";

import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";

/**
 * A popover under one of the hero's score cards. It mounts first and opens a frame later, then closes
 * before it unmounts, so it can move both ways. A press outside (for a touch, a tap) or focus moving elsewhere closes it;
 * `onClose` runs on every close, for whatever the card showed only while it was open.
 */
export function useHeroPopover(onClose?: () => void) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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
      const drop = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
        if (touch) close(false);
      };
      const release = () => {
        document.removeEventListener("click", drop, { capture: true });
        document.removeEventListener("pointerup", releaseAfterClick, { capture: true });
        document.removeEventListener("pointercancel", release, { capture: true });
      };
      // A touch's click can come a moment after the finger lifts, so the block outlasts the release briefly.
      const releaseAfterClick = (up: PointerEvent) => {
        if (up.pointerId === event.pointerId) window.setTimeout(release, 100);
      };
      document.addEventListener("click", drop, { capture: true, once: true });
      document.addEventListener("pointerup", releaseAfterClick, { capture: true });
      document.addEventListener("pointercancel", release, { capture: true });
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [close, open]);

  const toggle = () => {
    if (open) close(false);
    else if (mounted) setOpen(true);
    else setMounted(true);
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
    /** What the popover itself takes; see `HeroPopover`. */
    panel: { id, open, onClose: close, onClosed: () => setMounted(false) }
  };
}

export type HeroPopoverPanel = ReturnType<typeof useHeroPopover>["panel"];

/**
 * The popover under a score card: a dialog that Esc closes, unless `closeDisabled`, and that leaves the page once
 * its closing motion ends. `onClose(false)` keeps focus where the person moved it; `onClose(true)` returns it to the card.
 */
export function HeroPopover({ busy, children, className, closeDisabled = false, label, panel, panelRef, tabIndex }: {
  busy?: boolean;
  children: ReactNode;
  className?: string;
  closeDisabled?: boolean;
  label: string;
  panel: HeroPopoverPanel;
  panelRef?: Ref<HTMLDivElement>;
  tabIndex?: number;
}) {
  return (
    <div
      aria-busy={busy || undefined}
      aria-hidden={!panel.open}
      aria-label={label}
      // While it opens and closes it stays on the page; inert, none of it takes focus or clicks then.
      {...(!panel.open ? { inert: "" } : {})}
      className={cx(heroStyles.scorePopover, className, panel.open && heroStyles.open)}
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
