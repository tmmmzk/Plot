import { type ComponentProps, type ComponentPropsWithoutRef, forwardRef } from "react";
import { cx } from "../../lib/cx";
import { OverflowText } from "../ui";
import { PosterCardTitle } from "./PosterCards";
import posterStyles from "./poster.module.css";

export function PosterShelfFrame({ className, ...props }: ComponentPropsWithoutRef<"section">) {
  return <section {...props} data-poster-shelf="" className={cx(posterStyles.shelf, className)} />;
}
export function PosterGridFrame({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(posterStyles.grid, className)} />;
}
export const PosterCardSlot = forwardRef<HTMLElement, ComponentPropsWithoutRef<"article"> & { inRail?: boolean }>(function PosterCardSlot({ className, inRail = false, ...props }, ref) {
  return <article {...props} ref={ref} data-poster-card-slot="" className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail, className)} />;
});
export function PosterMetaRow({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(posterStyles.metaRow, className)} />;
}
export function PosterSummary({ className, ...props }: ComponentProps<typeof OverflowText>) {
  return <OverflowText {...props} data-poster-summary="" className={cx(posterStyles.summary, className)} />;
}
export function PosterSeasonBadge({ className, ...props }: ComponentPropsWithoutRef<"span">) {
  return <span {...props} className={cx(posterStyles.seasonBadge, className)} />;
}
export function PosterPresentation({ className, placeholder, posterUrl, title }: { className?: string; placeholder: string; posterUrl: string; title: string }) {
  return <div className={cx(posterStyles.card, className)} data-poster-card="">
    <span className={posterStyles.artwork} data-poster-artwork="">{posterUrl ? <img alt="" loading="lazy" src={posterUrl} /> : <span className={posterStyles.placeholder}>{placeholder}</span>}</span>
    <PosterCardTitle title={title} />
  </div>;
}
