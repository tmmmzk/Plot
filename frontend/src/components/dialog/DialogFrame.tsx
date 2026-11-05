import { useT } from "../../i18n";
import { faArrowLeft, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { IconButton } from "../ui";
import { isVisibleOverlayElement, trapOverlayTab } from "../../lib/overlay";
import { DialogConfirm, type DialogQuestion } from "./DialogConfirm";
import { useDialogPresence } from "./dialogPresenceContext";
import { cx } from "../../lib/cx";
import styles from "./dialog.module.css";

/** Matches the closing backdrop animation in dialog.module.css. */
const CONFIRM_LEAVE_MS = 180;

/** `discarded` keeps the discard question on screen while the dialog itself leaves. */
type DiscardState = "idle" | "asking" | "discarded";

/**
 * Focuses what the dialog marks to start on, or else the panel itself, which shows no ring; Tab then moves to
 * the first control. Picking the first field instead showed a selected field in every form and raised the
 * keyboard on a phone, so only a dialog that exists to type one value marks its field.
 */
function focusDialogStart(panel: HTMLElement) {
  // A field that took focus as it mounted, through React's `autoFocus`, keeps it; React leaves no
  // `autofocus` attribute behind to find.
  const active = document.activeElement;
  if (active !== panel && panel.contains(active)) return;
  const preferred = panel.querySelector<HTMLElement>("[data-dialog-initial-focus], [autofocus]");
  const target = preferred && isVisibleOverlayElement(preferred) ? preferred : panel;
  target.focus({ preventScroll: true });
}

/**
 * A dialog panel inside a `DialogPresence`. `onClose` asks the parent to stop rendering the
 * dialog; the presence plays the exit motion and owns the backdrop.
 */
export function DialogFrame({
  children,
  className = "",
  backLabel,
  closeDisabled = false,
  dirty = false,
  dismissible = true,
  discardDescription,
  onBack,
  onClose,
  question = null,
  size = "default",
  stage,
  title,
  variant = "default"
}: {
  children: ReactNode;
  /**
   * The dialog's own content layout. The frame's size comes from `size`, or from the `--dialog-*`
   * variables in dialog.module.css that this class may set.
   */
  className?: string;
  backLabel?: string;
  closeDisabled?: boolean;
  /** Closing now would lose input, so closing asks before discarding it. */
  dirty?: boolean;
  /**
   * False hides the close button and ignores Escape and the backdrop, so only a `data-dialog-close`
   * control inside closes it, as when the dialog shows something that cannot be seen again.
   */
  dismissible?: boolean;
  /** What closing would lose, shown in the discard question. */
  discardDescription?: ReactNode;
  onBack?: () => void;
  onClose: () => void;
  /** A yes/no question stacked over this dialog, such as a delete confirmation; null hides it. */
  question?: DialogQuestion | null;
  /** `compact` fits a short question such as a delete confirmation. */
  size?: "compact" | "default";
  /** Names the step a multi-step dialog shows; a new value fades in the content and moves focus. */
  stage?: string;
  title: string;
  /** `sheet` rises from the bottom edge on a phone; `media` shows a picture on its own, without a panel. */
  variant?: "default" | "sheet" | "media";
}) {
  const t = useT();
  if (backLabel === undefined) backLabel = t("common.dialogFrame.back");
  if (discardDescription === undefined) discardDescription = t("common.dialogFrame.discardDescription");
  const presence = useDialogPresence();
  if (!presence) throw new Error("DialogFrame must be rendered inside a DialogPresence.");
  const titleId = useId();
  const [discard, setDiscard] = useState<DiscardState>("idle");
  const panelRef = useRef<HTMLElement | null>(null);
  const previousStageRef = useRef(stage);
  const leaving = presence.leaving !== null;

  const discardAndClose = useCallback(() => {
    setDiscard("discarded");
    onClose();
  }, [onClose]);
  const asked: DialogQuestion | null = discard !== "idle" ? {
    cancelLabel: t("common.dialogFrame.continueEditing"),
    confirmLabel: t("common.dialogFrame.close"),
    description: discardDescription,
    title: t("common.dialogFrame.discardTitle"),
    onCancel: () => setDiscard("idle"),
    onConfirm: discardAndClose
  } : question;

  // The question layer stays for its exit motion after nothing asks; a new id remounts it when a
  // question comes back while the last one is leaving, so the new one takes focus.
  const [layer, setLayer] = useState<{ id: number; leaving: boolean } | null>(null);
  const lastQuestionRef = useRef(asked);
  if (asked) lastQuestionRef.current = asked;
  if (asked && (!layer || layer.leaving)) setLayer({ id: (layer?.id ?? 0) + 1, leaving: false });
  else if (!asked && layer && !layer.leaving) setLayer({ id: layer.id, leaving: true });
  const shownQuestion = asked ?? lastQuestionRef.current;

  const blocked = leaving || (layer !== null && !layer.leaving) || discard === "discarded";
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const requestClose = useCallback(() => {
    if (closeDisabled || blocked) return;
    if (dirty) {
      setDiscard("asking");
      return;
    }
    onClose();
  }, [blocked, closeDisabled, dirty, onClose]);

  const requestDismiss = useCallback(() => {
    if (dismissible) requestClose();
  }, [dismissible, requestClose]);

  const requestBack = useCallback(() => {
    if (closeDisabled || blocked) return;
    onBack?.();
  }, [blocked, closeDisabled, onBack]);

  useEffect(() => {
    if (!layer?.leaving) return;
    const timer = window.setTimeout(() => setLayer(null), CONFIRM_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [layer]);

  const backdropClassName = variant === "sheet" ? styles.sheetBackdrop : "";
  useLayoutEffect(() => {
    if (!leaving) presence.setBackdropClassName(backdropClassName);
  }, [backdropClassName, leaving, presence]);

  // Registered before paint, so a backdrop click never meets the previous screen's rules.
  useLayoutEffect(() => {
    if (leaving) return;
    presence.setBackdropRequest(requestDismiss);
    return () => presence.setBackdropRequest(null);
  }, [leaving, presence, requestDismiss]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    const panel = panelRef.current;
    // Keys from a question stacked over this dialog bubble here through the React tree.
    if (!panel || !(event.target instanceof Node) || !panel.contains(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestDismiss();
      return;
    }
    trapOverlayTab(panel, event);
  }, [requestDismiss]);

  // A focused control that turns itself off, such as a button that becomes "added", drops focus to the
  // page, where the panel hears no keys. Keys pressed then still belong to the dialog on top.
  useEffect(() => {
    if (leaving) return;
    const handleLostKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      const active = document.activeElement;
      if (!panel || blockedRef.current || (active && active !== document.body)) return;
      const dialogs = document.querySelectorAll("[role=dialog][aria-modal=true]");
      if (dialogs[dialogs.length - 1] !== panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        requestDismiss();
        return;
      }
      trapOverlayTab(panel, event);
    };
    document.addEventListener("keydown", handleLostKeyDown);
    return () => document.removeEventListener("keydown", handleLostKeyDown);
  }, [leaving, requestDismiss]);

  // The presence returns focus to the opener when the last dialog starts closing.
  useLayoutEffect(() => {
    if (panelRef.current) focusDialogStart(panelRef.current);
  }, []);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.toggleAttribute("inert", blocked);
  }, [blocked]);

  // The question returns focus to where it was asked from; when that is gone, such as a deleted
  // row, focus starts over in the dialog. Passive, so it runs after the question's own attempt.
  const questionLeaving = layer?.leaving ?? false;
  useEffect(() => {
    const panel = panelRef.current;
    if (!questionLeaving || leaving || !panel || panel.contains(document.activeElement)) return;
    focusDialogStart(panel);
  }, [leaving, questionLeaving]);

  // Replaced content can drop focus to the page even without a new stage, as when a detail loads.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel && !blockedRef.current && !panel.contains(document.activeElement)) focusDialogStart(panel);
  }, [stage, title]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const changed = previousStageRef.current !== stage;
    previousStageRef.current = stage;
    if (!changed || !panel) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Restart the fade before this frame paints, so the new stage never shows at full opacity first.
    panel.classList.remove(styles.stageTransitioning);
    void panel.offsetWidth;
    panel.classList.add(styles.stageTransitioning);
  }, [stage]);

  return (
    <section
      aria-hidden={leaving || undefined}
      aria-labelledby={titleId}
      aria-modal={leaving ? undefined : "true"}
      className={cx(styles.panel, size === "compact" && styles.compact, variant === "sheet" && styles.sheet, variant === "media" && styles.media, className, presence.leaving === "swap" && styles.swapOut)}
      ref={panelRef}
      role="dialog"
      tabIndex={-1}
      onClick={(event) => {
        const target = event.target;
        if (target instanceof Element && panelRef.current?.contains(target) && target.closest("[data-dialog-close]")) requestClose();
      }}
      onKeyDown={handleKeyDown}
      onAnimationEnd={(event) => {
        // The stage content animates, not the panel, so the end arrives from a child.
        if (event.animationName === "dialogStageReveal") event.currentTarget.classList.remove(styles.stageTransitioning);
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header className={styles.header}>
        {onBack && (
          <IconButton className={styles.back} disabled={closeDisabled} label={backLabel} onClick={requestBack}>
            <FontAwesomeIcon icon={faArrowLeft} />
          </IconButton>
        )}
        <h2 id={titleId}>{title}</h2>
        {dismissible && (
          <IconButton className={styles.close} disabled={closeDisabled} label={t("common.dialogFrame.close")} onClick={requestClose}>
            <FontAwesomeIcon icon={faXmark} />
          </IconButton>
        )}
      </header>
      {children}
      {layer && shownQuestion && <DialogConfirm
        key={layer.id}
        {...shownQuestion}
        closing={layer.leaving || leaving}
        returnFocus={!leaving}
      />}
    </section>
  );
}
