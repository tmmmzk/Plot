import { FactsSkeleton } from "./DetailSkeleton";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";

import { DetailSection, Tooltip } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getProviderName } from "../../lib/mediaDefinitions";
import { getDetailRows, type DetailRowsSource } from "./detailMetadata";
import { formatNextRelease, nextReleaseWhen } from "../../lib/nextRelease";
import type { MediaItem } from "../../types/library";
import type { NextRelease } from "../../types/releaseSchedules";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import detailStyles from "./detail.module.css";

function NextReleaseSection({ nextRelease, preferences }: { nextRelease: NextRelease; preferences: UserPreferences }) {
  const episode =
    nextRelease.season_number === null
      ? `에피소드 ${nextRelease.episode_number}`
      : `시즌 ${nextRelease.season_number} · 에피소드 ${nextRelease.episode_number}`;
  const schedule = formatNextRelease(nextRelease, preferences);
  const when = nextReleaseWhen(nextRelease);
  return (
    <DetailSection aria-label="다음 방영" className={cx(detailStyles.factsSection, "nextReleaseSection")}>
      <div className={detailStyles.nextReleaseContent}>
        <strong>{episode}</strong>
        <Tooltip content={schedule?.exact ?? when}>
          {(triggerProps) => (
            <time {...triggerProps} dateTime={when} tabIndex={0}>
              {schedule?.relative ?? when}
            </time>
          )}
        </Tooltip>
      </div>
    </DetailSection>
  );
}

export function LibraryDetailAside({
  facts,
  item,
  loading,
  preferences
}: {
  facts: DetailRowsSource;
  item: MediaItem;
  loading: boolean;
  preferences: UserPreferences;
}) {
  const detailRows = getDetailRows(facts, preferences, { includeAverageScore: false });
  const provider = item.source.provider;

  return (
    <div className={detailStyles.aside}>
      {item.next_release && <NextReleaseSection nextRelease={item.next_release} preferences={preferences} />}
      <DetailSection className={detailStyles.factsSection}>
        <h2>작품 정보</h2>
        {loading ? (
          <FactsSkeleton rows={7} />
        ) : (
          <dl className={detailStyles.factList}>
            {detailRows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            <div>
              <dt>공급자</dt>
              <dd>
                {item.source.url ? (
                  <a href={item.source.url} rel="noreferrer" target="_blank">
                    {getProviderName(provider)}
                    <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                  </a>
                ) : (
                  (getProviderName(provider))
                )}
              </dd>
            </div>
          </dl>
        )}
      </DetailSection>
    </div>
  );
}
