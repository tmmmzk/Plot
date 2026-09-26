import { faArrowLeft, faXmark } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { IconButton } from "../ui";
import { isVisibleOverlayElement, trapOverlayTab } from "../../lib/overlay";
import { DialogConfirm, type DialogQuestion } from "./DialogConfirm";
import { useDialogPresence } from "./dialogPresenceContext";

/** Matches the closing backdrop animation in dialogs.css. */
const CONFIRM_LEAVE_MS = 180;

/** `discarded` keeps the discard question on screen while the dialog itself leaves. */
type DiscardState = "idle" | "asking" | "discarded";

/**
 * Keeps a new stage's panel at the top edge the last stage had, so a taller or shorter stage grows
 * or shrinks downward instead of re-centering and shaking the header. Stays inside the backdrop.
 */
function holdStageTop(panel: HTMLElement, top: number) {
  panel.style.translate = "";
  const backdrop = panel.parentElement;
  if (!backdrop) return 0;
  const { paddingBottom, paddingTop } = getComputedStyle(backdrop);
  const lowest = Math.max(backdrop.clientHeight - parseFloat(paddingBottom) - panel.offsetHeight, parseFloat(paddingTop));
  const offset = Math.round(Math.min(Math.max(top, parseFloat(paddingTop)), lowest) - panel.offsetTop);
  if (offset) panel.style.translate = `0 ${offset}px`;
  return offset;
}

function focusDialogStart(panel: HTMLElement) {
  const preferred = panel.querySelector<HTMLElement>("[data-dialog-initial-focus], [autofocus]");
  const firstField = panel.querySelector<HTMLElement>([
    "input:not(:disabled):not([type='hidden']):not([tabindex='-1']):not([aria-hidden='true'])",
    "select:not(:disabled):not([tabindex='-1']):not([aria-hidden='true'])",
    "textarea:not(:disabled):not([tabindex='-1']):not([aria-hidden='true'])"
  ].join(","));
  const target = preferred && isVisibleOverlayElement(preferred)
    ? preferred
    : firstField && isVisibleOverlayElement(firstField) ? firstField : panel;
  target.focus({ preventScroll: true });
}

/**
 * A dialog panel inside a `DialogPresence`. `onClose` asks the parent to stop rendering the
 * dialog; the presence plays the exit motion and owns the backdrop.
 */
export function DialogFrame({
  backdropClassName = "",
  children,
  className,
  backLabel = "뒤로가기",
  closeDisabled = false,
  dirty = false,
  discardDescription = "변경 내용은 저장되지 않습니다.",
  onBack,
  onClose,
  question = null,
  title
}: {
  backdropClassName?: string;
  children: ReactNode;
  className: string;
  backLabel?: string;
  closeDisabled?: boolean;
  /** Closing now would lose input, so closing asks before discarding it. */
  dirty?: boolean;
  /** What closing would lose, shown in the discard question. */
  discardDescription?: ReactNode;
  onBack?: () => void;
  onClose: () => void;
  /** A yes/no question stacked over this dialog, such as a delete confirmation; null hides it. */
  question?: DialogQuestion | null;
  title: string;
}) {
  const presence = useDialogPresence();
  if (!presence) throw new Error("DialogFrame must be rendered inside a DialogPresence.");
  const titleId = useId();
  const [discard, setDiscard] = useState<DiscardState>("idle");
  const panelRef = useRef<HTMLElement | null>(null);
  const previousTitleRef = useRef(title);
  // Read before React applies the next stage, so the new stage can start from the same top edge.
  const stageOffsetRef = useRef(0);
  const stageTopRef = useRef<number | null>(null);
  // Where a stage change pinned the top edge; a later viewport resize fits it again.
  const heldTopRef = useRef<number | null>(null);
  if (title !== previousTitleRef.current && panelRef.current) {
    stageTopRef.current = panelRef.current.offsetTop + stageOffsetRef.current;
  }
  const leaving = presence.leaving !== null;

  const discardAndClose = useCallback(() => {
    setDiscard("discarded");
    onClose();
  }, [onClose]);
  const asked: DialogQuestion | null = discard !== "idle" ? {
    cancelLabel: "계속 편집",
    confirmLabel: "닫기",
    description: discardDescription,
    title: "저장하지 않고 닫을까요?",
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

  const requestBack = useCallback(() => {
    if (closeDisabled || blocked) return;
    onBack?.();
  }, [blocked, closeDisabled, onBack]);

  useEffect(() => {
    if (!layer?.leaving) return;
    const timer = window.setTimeout(() => setLayer(null), CONFIRM_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [layer]);

  useLayoutEffect(() => {
    if (!leaving) presence.setBackdropClassName(backdropClassName);
  }, [backdropClassName, leaving, presence]);

  useEffect(() => {
    if (leaving) return;
    presence.setBackdropRequest(requestClose);
    return () => presence.setBackdropRequest(null);
  }, [leaving, presence, requestClose]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    const panel = panelRef.current;
    // Keys from a question stacked over this dialog bubble here through the React tree.
    if (!panel || !(event.target instanceof Node) || !panel.contains(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    trapOverlayTab(panel, event);
  }, [requestClose]);

  // Rotating a phone or opening its keyboard shrinks the viewport after the top was pinned.
  useEffect(() => {
    const refit = () => {
      const panel = panelRef.current;
      if (panel && heldTopRef.current !== null) stageOffsetRef.current = holdStageTop(panel, heldTopRef.current);
    };
    window.addEventListener("resize", refit);
    window.visualViewport?.addEventListener("resize", refit);
    return () => {
      window.removeEventListener("resize", refit);
      window.visualViewport?.removeEventListener("resize", refit);
    };
  }, []);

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

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel && !blockedRef.current && !panel.contains(document.activeElement)) focusDialogStart(panel);
    const changed = previousTitleRef.current !== title;
    previousTitleRef.current = title;
    if (!changed || !panel) return;
    if (stageTopRef.current !== null) {
      stageOffsetRef.current = holdStageTop(panel, stageTopRef.current);
      heldTopRef.current = panel.offsetTop + stageOffsetRef.current;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Restart the fade before this frame paints, so the new stage never shows at full opacity first.
    panel.classList.remove("stageTransitioning");
    void panel.offsetWidth;
    panel.classList.add("stageTransitioning");
  }, [title]);

  return (
    <section
      aria-hidden={leaving || undefined}
      aria-labelledby={titleId}
      aria-modal={leaving ? undefined : "true"}
      className={`dialogPanel ${className}${presence.leaving === "swap" ? " dialogSwapOut" : ""}`}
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
        if (event.animationName === "dialogStageReveal") event.currentTarget.classList.remove("stageTransitioning");
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header className="dialogHeader">
        {onBack && (
          <IconButton className="dialogBack" disabled={closeDisabled} label={backLabel} onClick={requestBack}>
            <FontAwesomeIcon icon={faArrowLeft} />
          </IconButton>
        )}
        <h2 id={titleId}>{title}</h2>
        <IconButton className="dialogClose" disabled={closeDisabled} label="닫기" onClick={requestClose}>
          <FontAwesomeIcon icon={faXmark} />
        </IconButton>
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
