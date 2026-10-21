import { faCheck, faStar, faXmark } from "@fortawesome/free-solid-svg-icons";
import NumberFlow from "@number-flow/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";

import { updateTracking } from "../../api/library";
import { IconButton, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { applyTrackingChange } from "../../lib/trackingCache";
import type { TrackingRecord } from "../../types/library";
import heroStyles from "./detail-hero.module.css";

const STAR_COUNT = 10;
const STEP = 0.5;

type StarsStyle = CSSProperties & { "--score-fill": string };

/** The personal score card in the hero; with a record it opens the stars that change the latest record's score. */
export function PersonalScoreCard({ record }: { record: TrackingRecord | null }) {
  // Mounted first and opened a frame later, then closed before it unmounts, so it can move both ways.
  const [popoverMounted, setPopoverMounted] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  // The score the stars point at or hold, shown on the card until it is saved or dropped.
  const [preview, setPreview] = useState<number | null>(null);
  const popoverId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const value = <ScoreValue score={preview ?? record?.score ?? null} />;

  useEffect(() => {
    if (!popoverMounted) return;
    const frame = window.requestAnimationFrame(() => setPopoverOpen(true));
    return () => window.cancelAnimationFrame(frame);
  }, [popoverMounted]);

  useEffect(() => {
    if (!popoverOpen) return;
    const closeOutside = (event: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [popoverOpen]);

  function close(restoreFocus: boolean) {
    setPopoverOpen(false);
    setPreview(null);
    if (restoreFocus) buttonRef.current?.focus();
  }
  const toggle = () => {
    if (popoverOpen) close(false);
    else if (popoverMounted) setPopoverOpen(true);
    else setPopoverMounted(true);
  };

  if (!record) return <span className={cx(heroStyles.scoreCard, heroStyles.personal)}>{value}</span>;
  return (
    <div
      className={heroStyles.personalScore}
      ref={rootRef}
      onBlur={(event) => {
        // Only focus that lands elsewhere closes it. A click on a button that takes no focus, as in Safari,
        // leaves no target, and the pointer handler already closes it for clicks outside.
        const next = event.relatedTarget;
        if (popoverOpen && next && !event.currentTarget.contains(next)) close(false);
      }}
    >
      <button
        aria-controls={popoverMounted ? popoverId : undefined}
        aria-expanded={popoverOpen}
        aria-haspopup="dialog"
        className={cx(heroStyles.scoreCard, heroStyles.personal)}
        ref={buttonRef}
        type="button"
        onClick={toggle}
      >
        {value}
      </button>
      {popoverMounted && (
        <ScorePopover
          id={popoverId}
          open={popoverOpen}
          record={record}
          onClose={close}
          onClosed={() => setPopoverMounted(false)}
          onPreview={setPreview}
        />
      )}
    </div>
  );
}

function ScoreValue({ score }: { score: number | null }) {
  return (
    <>
      <em>내 평점</em>
      <span className={heroStyles.scoreValue}>
        <FontAwesomeIcon icon={faStar} />
        {score === null ? <><strong>-</strong><small>/ 10</small></> : (
          <strong>
            {/* "/ 10" rides inside the number so it slides with the digits instead of jumping. */}
            <NumberFlow
              className={heroStyles.scoreFlow}
              format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
              opacityTiming={numberFlowOpacityTiming}
              spinTiming={numberFlowTransformTiming}
              suffix={"\u00a0/ 10"}
              transformTiming={numberFlowTransformTiming}
              value={score}
            />
          </strong>
        )}
      </span>
    </>
  );
}

/**
 * Ten stars in half steps under the card, which shows the score being pointed at or chosen. A click, a touch
 * or the arrow keys only choose a score; the check button or Enter saves it, so trying a few scores leaves one
 * score change in the activity rather than one per try.
 */
function ScorePopover({
  id,
  onClose,
  onClosed,
  onPreview,
  open,
  record
}: {
  id: string;
  // `restoreFocus` is false when the person clicked somewhere else, which keeps the focus they moved.
  onClose: (restoreFocus: boolean) => void;
  // The closing motion ended, so the popover can leave the page.
  onClosed: () => void;
  onPreview: (score: number | null) => void;
  open: boolean;
  record: TrackingRecord;
}) {
  const queryClient = useQueryClient();
  const starsRef = useRef<HTMLDivElement>(null);
  // `hover` follows the mouse and goes when it leaves; `choice` stays until it is saved or the popover reopens.
  const [hover, setHover] = useState<number | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const mutation = useMutation({
    mutationFn: (score: number | null) => updateTracking(record.id, { score }),
    onSuccess: async (change) => {
      await applyTrackingChange(queryClient, change);
      onClose(true);
    }
  });
  const { reset: resetMutation } = mutation;
  const preview = hover ?? choice;
  const shown = preview ?? record.score;

  useEffect(() => {
    onPreview(preview);
  }, [onPreview, preview]);

  // Opening drops what was chosen and not saved last time, and a failed save's message, and moves focus to
  // the stars once they are no longer hidden. Closing keeps them, so the popover fades out as it was instead
  // of swapping its check for the clear button on the way.
  useEffect(() => {
    if (!open) return;
    setHover(null);
    setChoice(null);
    resetMutation();
    starsRef.current?.focus();
  }, [open, resetMutation]);

  const save = (score: number | null) => {
    if (mutation.isPending) return;
    if (score === record.score) onClose(true);
    else mutation.mutate(score);
  };
  const scoreAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const steps = Math.ceil(((event.clientX - box.left) / box.width) * STAR_COUNT / STEP);
    return Math.min(Math.max(steps, 1), STAR_COUNT / STEP) * STEP;
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = shown ?? 0;
    const next = {
      ArrowRight: current + STEP,
      ArrowUp: current + STEP,
      ArrowLeft: current - STEP,
      ArrowDown: current - STEP,
      Home: STEP,
      End: STAR_COUNT
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setChoice(Math.min(Math.max(next, STEP), STAR_COUNT));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (choice !== null) save(choice);
    }
  };

  return (
    <div
      aria-busy={mutation.isPending || undefined}
      aria-hidden={!open}
      aria-label="내 평점 매기기"
      className={cx(heroStyles.scorePopover, open && heroStyles.open)}
      id={id}
      role="dialog"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !mutation.isPending) {
          event.preventDefault();
          onClose(true);
        }
      }}
      onTransitionEnd={(event) => {
        if (!open && event.currentTarget === event.target && event.propertyName === "transform") onClosed();
      }}
    >
      <div className={heroStyles.scorePopoverRow}>
        <div
          aria-disabled={mutation.isPending || undefined}
          aria-label="내 평점"
          aria-valuemax={STAR_COUNT}
          // The stars choose from half a point, but a score of 0 saved elsewhere still reads within range.
          aria-valuemin={0}
          aria-valuenow={shown ?? undefined}
          aria-valuetext={shown === null ? "점수 없음" : `10점 중 ${shown.toFixed(1)}점`}
          className={heroStyles.scoreStars}
          ref={starsRef}
          role="slider"
          style={{ "--score-fill": `${((shown ?? 0) / STAR_COUNT) * 100}%` } as StarsStyle}
          tabIndex={open ? 0 : -1}
          onKeyDown={keyDown}
          onPointerDown={(event) => {
            // The primary button only; a touch or a pen counts as it too.
            if (mutation.isPending || event.button !== 0) return;
            setChoice(scoreAt(event));
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setHover(null);
          }}
          onPointerMove={(event) => {
            if (mutation.isPending) return;
            if (event.buttons & 1) setChoice(scoreAt(event));
            else if (event.pointerType === "mouse") setHover(scoreAt(event));
          }}
        >
          {[heroStyles.scoreStarsEmpty, heroStyles.scoreStarsFilled].map((layer) => (
            <span aria-hidden="true" className={layer} key={layer}>
              {Array.from({ length: STAR_COUNT }, (_, index) => <FontAwesomeIcon icon={faStar} key={index} />)}
            </span>
          ))}
        </div>
        {/* One fixed slot, so the stars stay put when the check takes the clear button's place. */}
        <span className={heroStyles.scoreAction}>
          {choice !== null ? (
            // No spinner: a save takes a moment, and a spinner would only flicker before the popover closes.
            <IconButton
              className={heroStyles.scoreConfirm}
              disabled={mutation.isPending}
              label="점수 저장"
              tabIndex={open ? undefined : -1}
              title="점수 저장"
              onClick={() => save(choice)}
            >
              <FontAwesomeIcon icon={faCheck} />
            </IconButton>
          ) : record.score !== null && (
            <IconButton
              className={heroStyles.scoreClear}
              disabled={mutation.isPending}
              label="점수 지우기"
              tabIndex={open ? undefined : -1}
              title="점수 지우기"
              onClick={() => save(null)}
            >
              <FontAwesomeIcon icon={faXmark} />
            </IconButton>
          )}
        </span>
      </div>
      {mutation.error && <Notice state="error">{mutation.error.message}</Notice>}
    </div>
  );
}
