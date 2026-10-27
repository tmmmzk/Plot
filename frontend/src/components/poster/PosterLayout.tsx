import { type ComponentProps, type ComponentPropsWithoutRef, forwardRef } from "react";
import { cx } from "../../lib/cx";
import { OverflowText } from "../ui";
import { PosterCardTitle } from "./PosterCards";
import posterStyles from "./poster.module.css";

export const PosterShelfFrame = forwardRef<HTMLElement, ComponentPropsWithoutRef<"section">>(function PosterShelfFrame({ className, ...props }, ref) {
  return <section {...props} ref={ref} className={cx(posterStyles.shelf, className)} />;
});
/** `compact` sets smaller titles and meta lines for the small cards of a picker. */
export function PosterGridFrame({ className, compact = false, ...props }: ComponentPropsWithoutRef<"div"> & { compact?: boolean }) {
  return <div {...props} className={cx(posterStyles.grid, compact && posterStyles.compact, className)} />;
}
export const PosterCardSlot = forwardRef<HTMLElement, ComponentPropsWithoutRef<"article"> & { inRail?: boolean }>(function PosterCardSlot({ className, inRail = false, ...props }, ref) {
  return <article {...props} ref={ref} className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail, className)} />;
});
export function PosterMetaRow({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(posterStyles.metaRow, className)} />;
}
/** `textOnly` sets a summary that is only words as a centred line of its own. */
export function PosterSummary({ className, textOnly = false, ...props }: ComponentProps<typeof OverflowText> & { textOnly?: boolean }) {
  return <OverflowText {...props} className={cx(posterStyles.summary, textOnly && posterStyles.textOnly, className)} />;
}
export function PosterSeasonBadge({ className, ...props }: ComponentPropsWithoutRef<"span">) {
  return <span {...props} className={cx(posterStyles.seasonBadge, className)} />;
}
export function PosterPresentation({ className, placeholder, posterUrl, title }: { className?: string; placeholder: string; posterUrl: string; title: string }) {
  return <div className={cx(posterStyles.card, posterStyles.static, className)}>
    <span className={posterStyles.artwork}>{posterUrl ? <img alt="" loading="lazy" src={posterUrl} /> : <span className={posterStyles.placeholder}>{placeholder}</span>}</span>
    <PosterCardTitle title={title} />
  </div>;
}
