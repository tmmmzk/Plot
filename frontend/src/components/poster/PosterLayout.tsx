import { type ComponentProps, type ComponentPropsWithoutRef } from "react";
import { cx } from "../../lib/cx";
import { OverflowText } from "../ui";
import { PosterCardTitle, PosterImage } from "./PosterCards";
import posterStyles from "./poster.module.css";

export function PosterShelfFrame({ className, ...props }: ComponentProps<"section">) {
  return <section {...props} className={cx(posterStyles.shelf, className)} />;
}
/** `compact` sets smaller titles and meta lines for the small cards of a picker. */
export function PosterGridFrame({ className, compact = false, ...props }: ComponentPropsWithoutRef<"div"> & { compact?: boolean }) {
  return <div {...props} className={cx(posterStyles.grid, compact && posterStyles.compact, className)} />;
}
export function PosterCardSlot({ className, inRail = false, ...props }: ComponentProps<"article"> & { inRail?: boolean }) {
  return <article {...props} className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail, className)} />;
}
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
    <span className={posterStyles.artwork}>{posterUrl ? <PosterImage key={posterUrl} url={posterUrl} /> : <span className={posterStyles.placeholder}>{placeholder}</span>}</span>
    <PosterCardTitle title={title} />
  </div>;
}
