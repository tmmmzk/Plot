import { useT, type Translate } from "../../i18n";
import type { ReactNode } from "react";
import { faArrowUpRightFromSquare, faRotateRight, faStar } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { OverflowText } from "../../components/ui";
import { calendarDate, formatPartialDate, normalizeCommunityScore } from "../../lib/format";
import { cx } from "../../lib/cx";
import { episodeTitle, getStatusIcon, getStatusLabel, seasonNumberLabel } from "../../lib/mediaDefinitions";
import { daysUntilText } from "../../lib/nextRelease";
import type { MediaStructure, StructureItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { seasonName } from "./seasonOverview";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";
import posterStyles from "../../components/poster/poster.module.css";

type SeasonGroup = MediaStructure["groups"][number];

export function SeasonRail({ groups, posterUrl, preferences, onOpen, summary, workTitles }: {
  groups: SeasonGroup[];
  posterUrl: string;
  preferences: UserPreferences;
  onOpen: (season: string) => void;
  summary?: (group: SeasonGroup) => string | undefined;
  workTitles: (string | null)[];
}) {
  const t = useT();
  return (
    <div className={structureStyles.block}>
      <DragScrollRail className={detailStyles.relatedMediaRail} heading={<h2>{t("media.formats.season")}</h2>} headingClassName={structureStyles.heading} itemCount={groups.length} label={t("media.formats.season")}>
        {groups.map((group) => {
          const name = seasonName(group, workTitles);
          const label = name ? `${seasonNumberLabel(t, group.number ?? group.id)} · ${name}` : seasonNumberLabel(t, group.number ?? group.id);
          const groupSummary = summary?.(group) ?? (group.item_count !== null ? t("detail.structure.episodeCount", { count: group.item_count }) : group.released_at ? formatPartialDate(group.released_at, preferences) : t("detail.structure.noRecords"));
          return (
            <PosterCardSlot inRail key={group.id}>
              <PosterButton label={`${label}: ${groupSummary}`} onOpen={() => onOpen(group.id)} placeholder="TV" posterUrl={group.poster_url || posterUrl} title={label} />
              <PosterMetaRow><PosterSummary textOnly tooltip={groupSummary}>{groupSummary}</PosterSummary></PosterMetaRow>
            </PosterCardSlot>
          );
        })}
      </DragScrollRail>
    </div>
  );
}

// An edition's publishers and page count.
function structureItemLabel(t: Translate, item: StructureItem) {
  return [(item.publishers ?? []).slice(0, 2).join(", "), item.pages ? t("detail.structure.pages", { count: item.pages }) : ""].filter(Boolean).join(" · ");
}

export function StructureItemRow({ item, preferences, children, actions }: {
  item: StructureItem;
  preferences: UserPreferences;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const t = useT();
  const title = item.title || t("detail.structure.untitled");
  const metadata = [structureItemLabel(t, item), item.released_at ? formatPartialDate(item.released_at, preferences) : "", item.duration_minutes ? t("detail.structure.minutes", { minutes: item.duration_minutes }) : ""].filter(Boolean).join(" · ");
  return (
    <article className={structureStyles.item}>
      {item.image_url ? <img alt="" loading="lazy" src={item.image_url} /> : <span aria-hidden="true" className={structureStyles.mediaPlaceholder} />}
      <span className={structureStyles.number}>{item.number ?? "-"}</span>
      <div>
        <OverflowText as="strong" tooltip={title}>{title}</OverflowText>
        <OverflowText tooltip={metadata}>{metadata}</OverflowText>
        {item.description && <p>{item.description}</p>}
        {children}
      </div>
      {(actions || item.external_url) && (
        <div className={structureStyles.itemActions}>
          {actions}
          {item.external_url && <a aria-label={t("detail.structure.openOriginal", { title })} className={structureStyles.iconButton} href={item.external_url} rel="noreferrer" target="_blank" title={t("detail.structure.original")}><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
        </div>
      )}
    </article>
  );
}

// An episode that airs on a day still to come: the day, if the provider names one.
function upcomingDay(item: StructureItem) {
  if (item.released_at?.precision !== "day") return null;
  const date = calendarDate(item.released_at.value);
  const today = new Date();
  return date > new Date(today.getFullYear(), today.getMonth(), today.getDate()) ? date : null;
}

// The still carries the episode's state the way a poster card carries a work's: a status icon for a watched
// episode, with how many times when more than once, and the days until an episode yet to air.
function EpisodeState({ item, preferences, watchCount }: { item: StructureItem; preferences: UserPreferences; watchCount?: number }) {
  const t = useT();
  const upcoming = upcomingDay(item);
  if (upcoming) {
    return (
      <span className={cx(posterStyles.statusMetadata, posterStyles.nextRelease, structureStyles.episodeState)}>
        <time dateTime={item.released_at!.value} title={formatPartialDate(item.released_at!, preferences)}>{daysUntilText(upcoming)}</time>
      </span>
    );
  }
  if (!watchCount) return null;
  return (
    <span className={cx(posterStyles.statusMetadata, structureStyles.episodeState)}>
      <span className={cx(posterStyles.statusIcon, posterStyles["status-completed"], structureStyles.episodeStatusIcon)} title={getStatusLabel(t, "completed")}>
        <FontAwesomeIcon className={posterStyles.statusGlyph} icon={getStatusIcon("completed")} />
      </span>
      {/* A repeat viewing reads as a rewatched work's card does: the replay icon and which viewing it is. */}
      {watchCount > 1 && <span className={cx(posterStyles.statusPill, structureStyles.episodeRewatch)} title={t("detail.structure.watches", { count: watchCount })}><FontAwesomeIcon icon={faRotateRight} />{watchCount}</span>}
    </span>
  );
}

/**
 * A TV episode: its still, number, title, air date with runtime and provider rating, and synopsis. Like a credit card,
 * the whole card is the way in: it opens the episode's tracking where the page tracks it, else the provider's page.
 * The tracking card is named for what it does, as the poster cards are. Wide screens set the still beside the copy,
 * two cards to a row; a phone keeps a small still beside the title and runs the synopsis under both.
 */
export function EpisodeRow({ item, preferences, onOpen, openDisabled, watchCount }: {
  item: StructureItem;
  preferences: UserPreferences;
  // Opens the episode's tracking, where the page tracks it.
  onOpen?: () => void;
  openDisabled?: boolean;
  // How many times the episode was watched, where the page tracks it.
  watchCount?: number;
}) {
  const t = useT();
  const title = episodeTitle(t, item);
  const score = item.rating ? normalizeCommunityScore(item.rating.value, item.rating.scale)?.toFixed(1) : undefined;
  const content = <>
    <div className={structureStyles.episodeMedia}>
      {item.image_url
        ? <img alt="" className={structureStyles.episodeStill} loading="lazy" src={item.image_url} />
        : <span aria-hidden="true" className={structureStyles.episodeStill}>{item.number !== null ? `E${item.number}` : ""}</span>}
      <EpisodeState item={item} preferences={preferences} watchCount={watchCount} />
    </div>
    <div className={structureStyles.episodeCopy}>
      {item.number !== null && <span className={structureStyles.episodeNumber}>{t("detail.structure.episode", { number: item.number })}</span>}
      <OverflowText as="strong" className={structureStyles.episodeTitle} focusParent tooltip={title}>{title}</OverflowText>
      {/* When and how long, then the score apart at the end, as a score reads elsewhere: a quiet star and its number. */}
      {(item.released_at || !!item.duration_minutes || score) && (
        <div className={structureStyles.episodeFacts}>
          {item.released_at && <span>{formatPartialDate(item.released_at, preferences)}</span>}
          {!!item.duration_minutes && <span>{t("detail.structure.minutes", { minutes: item.duration_minutes })}</span>}
          {score && <span className={structureStyles.episodeScore} title={t("detail.structure.rating", { score })}><FontAwesomeIcon icon={faStar} /><strong>{score}</strong></span>}
        </div>
      )}
    </div>
    {item.description && <p className={structureStyles.episodeDescription}>{item.description}</p>}
  </>;
  if (onOpen) {
    return (
      <button aria-haspopup="dialog" aria-label={t("detail.structure.trackEpisode", { title })} className={structureStyles.episode} disabled={openDisabled} onClick={onOpen} type="button">
        {content}
      </button>
    );
  }
  if (item.external_url) {
    return <a className={structureStyles.episode} href={item.external_url} rel="noreferrer" target="_blank">{content}</a>;
  }
  return <article className={structureStyles.episode}>{content}</article>;
}
