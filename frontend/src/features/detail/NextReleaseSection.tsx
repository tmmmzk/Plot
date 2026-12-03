import { useT } from "../../i18n";
import { DetailSection, Tooltip } from "../../components/ui";
import { episodeNumbersLabel, episodeSeasonPrefix } from "../../lib/mediaDefinitions";
import { formatNextRelease, isNextReleaseAhead, nextReleaseWhen } from "../../lib/nextRelease";
import type { NextRelease } from "../../types/releaseSchedules";
import type { UserPreferences } from "../../types/preferences";
import detailStyles from "./detail.module.css";

export function NextReleaseSection({ nextRelease, preferences }: { nextRelease: NextRelease; preferences: UserPreferences }) {
  const t = useT();
  if (!isNextReleaseAhead(nextRelease)) return null;
  const episodes = t(nextRelease.episode_numbers.length > 1 ? "detail.structure.episodes" : "detail.structure.episode", { number: episodeNumbersLabel(t, nextRelease.episode_numbers) });
  const episode =
    nextRelease.season_number === null ? episodes : `${episodeSeasonPrefix(t, nextRelease.season_number)}${episodes}`;
  const schedule = formatNextRelease(nextRelease, preferences);
  const when = nextReleaseWhen(nextRelease);
  return (
    <DetailSection aria-label={t("detail.nextRelease.heading")} className={detailStyles.factsSection}>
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
