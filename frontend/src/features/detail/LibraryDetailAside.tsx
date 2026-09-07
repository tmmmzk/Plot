import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";

import { FactsSkeleton } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { formatDate, getDetailRows, providerNames } from "../../lib/media";
import type { LibraryItem, NextRelease, UserPreferences } from "../../types";

function formatNextReleaseTime(nextRelease: NextRelease, preferences: UserPreferences) {
  const date = new Date(nextRelease.airs_at);
  if (Number.isNaN(date.getTime())) return nextRelease.airs_at;
  const dateText = formatDate(nextRelease.airs_at, preferences);
  if (nextRelease.precision === "date") return dateText;
  const timeText = new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
  return `${dateText} ${timeText}`;
}

function NextReleaseSection({ nextRelease, preferences }: { nextRelease: NextRelease; preferences: UserPreferences }) {
  const episode =
    nextRelease.season_number === null
      ? `에피소드 ${nextRelease.episode_number}`
      : `시즌 ${nextRelease.season_number} · 에피소드 ${nextRelease.episode_number}`;
  return (
    <section aria-label="방영 중" className="factsSection detailSection nextReleaseSection">
      <div className="detailSectionHeading">
        <h2>방영 중</h2>
      </div>
      <div className="nextReleaseContent">
        <strong>{episode}</strong>
        <time dateTime={nextRelease.airs_at}>{formatNextReleaseTime(nextRelease, preferences)}</time>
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
