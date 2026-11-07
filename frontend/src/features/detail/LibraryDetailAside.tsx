import { useT } from "../../i18n";
import { FactsSkeleton, factRowsFor } from "./DetailSkeleton";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";

import { DetailSection } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getProviderName } from "../../lib/mediaDefinitions";
import { getDetailRows, type DetailRowsSource } from "./detailMetadata";
import { NextReleaseSection } from "./NextReleaseSection";
import type { MediaItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import detailStyles from "./detail.module.css";

export function LibraryDetailAside({
  facts,
  item,
  loading,
  preferences,
  season
}: {
  facts: DetailRowsSource;
  item: MediaItem;
  loading: boolean;
  preferences: UserPreferences;
  season: boolean;
}) {
  const t = useT();
  const detailRows = getDetailRows(t, facts, preferences, { includeAverageScore: false });
  const provider = item.source.provider;

  return (
    <div className={detailStyles.aside}>
      {item.next_release && <NextReleaseSection nextRelease={item.next_release} preferences={preferences} />}
      <DetailSection className={detailStyles.factsSection}>
        <h2>{t("detail.metadata.heading")}</h2>
        {loading ? (
          <FactsSkeleton rows={factRowsFor(item.media_type, season)} />
        ) : (
          <dl className={detailStyles.factList}>
            {detailRows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            <div>
              <dt>{t("detail.metadata.provider")}</dt>
              <dd>
                {item.source.url ? (
                  <a href={item.source.url} rel="noreferrer" target="_blank">
                    {getProviderName(t, provider)}
                    <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                  </a>
                ) : (
                  (getProviderName(t, provider))
                )}
              </dd>
            </div>
          </dl>
        )}
      </DetailSection>
    </div>
  );
}
