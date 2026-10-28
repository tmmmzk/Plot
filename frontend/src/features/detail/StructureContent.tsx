import type { ReactNode } from "react";
import { faArrowUpRightFromSquare, faStar } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { OverflowText } from "../../components/ui";
import { calendarDate, formatPartialDate, normalizeCommunityScore } from "../../lib/format";
import { cx } from "../../lib/cx";
import { getStatusIcon, getStatusLabel } from "../../lib/mediaDefinitions";
import { daysUntilText } from "../../lib/nextRelease";
import type { MediaStructure, StructureItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { seasonName, seasonNumberLabel } from "./seasonOverview";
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
  return (
    <div className={structureStyles.block}>
      <DragScrollRail className={detailStyles.relatedMediaRail} heading={<h2>시즌</h2>} headingClassName={structureStyles.heading} itemCount={groups.length} label="시즌">
        {groups.map((group) => {
          const name = seasonName(group, workTitles);
          const label = name ? `${seasonNumberLabel(group.number ?? group.id)} · ${name}` : seasonNumberLabel(group.number ?? group.id);
          const groupSummary = summary?.(group) ?? (group.item_count !== null ? `${group.item_count}개 에피소드` : group.released_at ? formatPartialDate(group.released_at, preferences) : "기록 없음");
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
function structureItemLabel(item: StructureItem) {
  return [...(item.publishers ?? []).slice(0, 2), item.pages ? `${item.pages}페이지` : ""].filter(Boolean).join(" · ");
}

export function StructureItemRow({ item, preferences, children, actions }: {
  item: StructureItem;
  preferences: UserPreferences;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const metadata = [structureItemLabel(item), item.released_at ? formatPartialDate(item.released_at, preferences) : "", item.duration_minutes ? `${item.duration_minutes}분` : ""].filter(Boolean).join(" · ");
  return (
    <article className={structureStyles.item}>
      {item.image_url && <img alt="" loading="lazy" src={item.image_url} />}
      <span className={structureStyles.number}>{item.number ?? "-"}</span>
      <div>
        <OverflowText as="strong" tooltip={item.title}>{item.title}</OverflowText>
        <OverflowText tooltip={metadata}>{metadata}</OverflowText>
        {item.description && <p>{item.description}</p>}
        {children}
      </div>
      {(actions || item.external_url) && (
        <div className={structureStyles.itemActions}>
          {actions}
          {item.external_url && <a aria-label={`${item.title} 원본 열기`} className={structureStyles.iconButton} href={item.external_url} rel="noreferrer" target="_blank" title="원본 열기"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
        </div>
      )}
    </article>
  );
}

/**
 * A TV episode: its still, title, number with air date, runtime and provider rating, and synopsis. The watch button in
 * `actions` sits by the title; the link to the provider's page stays small at the end of the facts. Wide screens set
 * the still beside the copy, two cards to a row; a phone stacks them.
 */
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
  const upcoming = upcomingDay(item);
  if (upcoming) {
    return (
      <span className={cx(posterStyles.statusMetadata, posterStyles.nextRelease)}>
        <time dateTime={item.released_at!.value} title={formatPartialDate(item.released_at!, preferences)}>{daysUntilText(upcoming)}</time>
      </span>
    );
  }
  if (!watchCount) return null;
  return (
    <span className={posterStyles.statusMetadata}>
      <span className={cx(posterStyles.statusIcon, posterStyles["status-completed"])} title={getStatusLabel("completed")}>
        <FontAwesomeIcon className={posterStyles.statusGlyph} icon={getStatusIcon("completed")} />
      </span>
      {watchCount > 1 && <span className={posterStyles.statusPill}>{watchCount}회</span>}
    </span>
  );
}

export function EpisodeRow({ item, preferences, children, actions, watchCount }: {
  item: StructureItem;
  preferences: UserPreferences;
  children?: ReactNode;
  actions?: ReactNode;
  // How many times the episode was watched, where the page tracks it.
  watchCount?: number;
}) {
  const score = item.rating ? normalizeCommunityScore(item.rating.value, item.rating.scale)?.toFixed(1) : undefined;
  return (
    <article className={structureStyles.episode}>
      <div className={structureStyles.episodeMedia}>
        {item.image_url
          ? <img alt="" className={structureStyles.episodeStill} loading="lazy" src={item.image_url} />
          : <span aria-hidden="true" className={structureStyles.episodeStill}>{item.number !== null ? `E${item.number}` : ""}</span>}
        <EpisodeState item={item} preferences={preferences} watchCount={watchCount} />
      </div>
      <div className={structureStyles.episodeCopy}>
        {/* Which episode it is, and what can be done with it, on a line of their own so the title has the
            card's whole width. */}
        {(item.number !== null || item.external_url || actions) && (
          <div className={structureStyles.episodeHead}>
            {item.number !== null && <span className={structureStyles.episodeNumber}>에피소드 {item.number}</span>}
            <div className={structureStyles.episodeActions}>
              {item.external_url && (
                <a aria-label={`${item.title} 원본 열기`} className={structureStyles.iconButton} href={item.external_url} rel="noreferrer" target="_blank" title="원본 열기">
                  <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                </a>
              )}
              {actions}
            </div>
          </div>
        )}
        <OverflowText as="strong" className={structureStyles.episodeTitle} tooltip={item.title}>{item.title}</OverflowText>
        {/* When and how long, then the score apart at the end, as a score reads elsewhere: a quiet star and its number. */}
        {(item.released_at || !!item.duration_minutes || score) && (
          <div className={structureStyles.episodeFacts}>
            {item.released_at && <span>{formatPartialDate(item.released_at, preferences)}</span>}
            {!!item.duration_minutes && <span>{item.duration_minutes}분</span>}
            {score && <span className={structureStyles.episodeScore} title={`평점 ${score} / 10`}><FontAwesomeIcon icon={faStar} /><strong>{score}</strong></span>}
          </div>
        )}
        {item.description && <p>{item.description}</p>}
        {children}
      </div>
    </article>
  );
}
