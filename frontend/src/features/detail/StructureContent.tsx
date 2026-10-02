import type { ReactNode } from "react";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { OverflowText } from "../../components/ui";
import { formatLooseDate, formatPublicationDate } from "../../lib/format";
import type { MediaStructure, StructureItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";

type SeasonGroup = MediaStructure["groups"][number];

export function SeasonRail({ groups, posterUrl, preferences, onOpen, summary }: {
  groups: SeasonGroup[];
  posterUrl: string;
  preferences: UserPreferences;
  onOpen: (season: string) => void;
  summary?: (group: SeasonGroup) => string | undefined;
}) {
  return (
    <div className="structureBlock">
      <DragScrollRail className="relatedMediaRail" heading={<h2>시즌</h2>} headingClassName="structureHeading" itemCount={groups.length} label="시즌">
        {groups.map((group) => {
          const groupSummary = summary?.(group) ?? (group.item_count !== null ? `${group.item_count}개 에피소드` : group.release_date ? formatLooseDate(group.release_date, preferences) : "기록 없음");
          return (
            <button className="relatedMediaCard" key={group.id} onClick={() => onOpen(group.id)} type="button">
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

export function StructureItemRow({ item, preferences, children, actions }: {
  item: StructureItem;
  preferences: UserPreferences;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const metadata = [item.subtitle, item.publication_date ? formatPublicationDate(item.publication_date, preferences) : item.release_date ? formatLooseDate(item.release_date, preferences) : "", item.duration_minutes ? `${item.duration_minutes}분` : ""].filter(Boolean).join(" · ");
  return (
    <article className="structureItem">
      {item.image_url && <img alt="" loading="lazy" src={item.image_url} />}
      <span className="structureNumber">{item.number ?? "-"}</span>
      <div>
        <OverflowText as="strong" tooltip={item.title}>{item.title}</OverflowText>
        <OverflowText tooltip={metadata}>{metadata}</OverflowText>
        {item.description && <p>{item.description}</p>}
        {children}
      </div>
      {(actions || item.external_url) && (
        <div className="structureItemActions">
          {actions}
          {item.external_url && <a aria-label={`${item.title} 원본 열기`} className="structureIconButton" href={item.external_url} rel="noreferrer" target="_blank" title="원본 열기"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
        </div>
      )}
    </article>
  );
}
