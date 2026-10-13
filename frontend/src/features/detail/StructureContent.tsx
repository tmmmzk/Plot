import type { ReactNode } from "react";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { OverflowText } from "../../components/ui";
import { formatPartialDate } from "../../lib/format";
import type { MediaStructure, StructureItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";

type SeasonGroup = MediaStructure["groups"][number];

export function SeasonRail({ groups, posterUrl, preferences, onOpen, summary }: {
  groups: SeasonGroup[];
  posterUrl: string;
  preferences: UserPreferences;
  onOpen: (season: string) => void;
  summary?: (group: SeasonGroup) => string | undefined;
}) {
  return (
    <div className={structureStyles.block}>
      <DragScrollRail className={detailStyles.relatedMediaRail} heading={<h2>시즌</h2>} headingClassName={structureStyles.heading} itemCount={groups.length} label="시즌">
        {groups.map((group) => {
          const groupSummary = summary?.(group) ?? (group.item_count !== null ? `${group.item_count}개 에피소드` : group.released_at ? formatPartialDate(group.released_at, preferences) : "기록 없음");
          return (
            <button data-related-media-card="" className={detailStyles.relatedMediaCard} key={group.id} onClick={() => onOpen(group.id)} type="button">
              <span>{group.poster_url || posterUrl ? <img alt="" loading="lazy" src={group.poster_url || posterUrl} /> : <span className="posterPlaceholder">TV</span>}</span>
              <OverflowText as="strong" focusParent tooltip={group.title}>{group.title}</OverflowText>
              <OverflowText as="em" tooltip={groupSummary}>{groupSummary}</OverflowText>
            </button>
          );
        })}
      </DragScrollRail>
    </div>
  );
}

// An episode's season and number ("S01E02"), or an edition's publishers and page count.
function structureItemLabel(item: StructureItem) {
  if (item.season_number != null && item.number != null) {
    return `S${String(item.season_number).padStart(2, "0")}E${String(item.number).padStart(2, "0")}`;
  }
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
