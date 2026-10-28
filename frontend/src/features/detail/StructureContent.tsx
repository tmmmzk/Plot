import type { ReactNode } from "react";
import { faArrowUpRightFromSquare, faStar } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { OverflowText } from "../../components/ui";
import { formatPartialDate, normalizeCommunityScore } from "../../lib/format";
import type { MediaStructure, StructureItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { seasonName, seasonNumberLabel } from "./seasonOverview";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";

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
export function EpisodeRow({ item, preferences, children, actions }: {
  item: StructureItem;
  preferences: UserPreferences;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const score = item.rating ? normalizeCommunityScore(item.rating.value, item.rating.scale)?.toFixed(1) : undefined;
  return (
    <article className={structureStyles.episode}>
      {item.image_url
        ? <img alt="" className={structureStyles.episodeStill} loading="lazy" src={item.image_url} />
        : <span aria-hidden="true" className={structureStyles.episodeStill}>{item.number !== null ? `E${item.number}` : ""}</span>}
      <div className={structureStyles.episodeCopy}>
        <div className={structureStyles.episodeHead}>
          <OverflowText as="strong" tooltip={item.title}>{item.title}</OverflowText>
          {actions && <div className={structureStyles.episodeActions}>{actions}</div>}
        </div>
        <div className={structureStyles.episodeFacts}>
          {item.number !== null && <span>에피소드 {item.number}</span>}
          {item.released_at && <span>{formatPartialDate(item.released_at, preferences)}</span>}
          {!!item.duration_minutes && <span>{item.duration_minutes}분</span>}
          {score && <span title={`평점 ${score} / 10`}><FontAwesomeIcon icon={faStar} />{score}</span>}
          {item.external_url && <a aria-label={`${item.title} 원본 열기`} href={item.external_url} rel="noreferrer" target="_blank" title="원본 열기"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
        </div>
        {item.description && <p>{item.description}</p>}
        {children}
      </div>
    </article>
  );
}
