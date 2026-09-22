import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";

import { FactsSkeleton, Tooltip } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { providerNames } from "../../lib/mediaDefinitions";
import { getDetailRows } from "./detailMetadata";
import { formatNextRelease } from "../../lib/nextRelease";
import type { LibraryItem, NextRelease } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";

function NextReleaseSection({ nextRelease, preferences }: { nextRelease: NextRelease; preferences: UserPreferences }) {
  const episode =
    nextRelease.season_number === null
      ? `에피소드 ${nextRelease.episode_number}`
      : `시즌 ${nextRelease.season_number} · 에피소드 ${nextRelease.episode_number}`;
  const schedule = formatNextRelease(nextRelease, preferences);
  return (
    <section aria-label="다음 방영" className="factsSection detailSection nextReleaseSection">
      <div className="nextReleaseContent">
        <strong>{episode}</strong>
        <Tooltip content={schedule?.exact ?? nextRelease.scheduled_at ?? nextRelease.scheduled_on}>
          {(triggerProps) => (
            <time {...triggerProps} dateTime={nextRelease.scheduled_at ?? nextRelease.scheduled_on} tabIndex={0}>
              {schedule?.relative ?? nextRelease.scheduled_at ?? nextRelease.scheduled_on}
            </time>
          )}
        </Tooltip>
      </div>
    </section>
  );
}

export function LibraryDetailAside({
  item,
  loading,
  metadata,
  preferences
}: {
  item: LibraryItem;
  loading: boolean;
  metadata: LibraryItem;
  preferences: UserPreferences;
}) {
  const detailRows = getDetailRows(metadata, { includeAverageScore: false });

  return (
    <div className="detailAside">
      {item.next_release && <NextReleaseSection nextRelease={item.next_release} preferences={preferences} />}
      <section className="factsSection detailSection">
        <h2>작품 정보</h2>
        {loading ? (
          <FactsSkeleton rows={7} />
        ) : (
          <dl className="factList">
            {detailRows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            <div>
              <dt>공급자</dt>
              <dd>
                {item.external_url ? (
                  <a href={item.external_url} rel="noreferrer" target="_blank">
                    {providerNames[item.provider] ?? item.provider}
                    <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                  </a>
                ) : (
                  (providerNames[item.provider] ?? item.provider)
                )}
              </dd>
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
