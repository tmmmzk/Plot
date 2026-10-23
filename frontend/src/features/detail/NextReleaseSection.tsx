import { DetailSection, Tooltip } from "../../components/ui";
import { formatNextRelease, isNextReleaseAhead, nextReleaseWhen } from "../../lib/nextRelease";
import type { NextRelease } from "../../types/releaseSchedules";
import type { UserPreferences } from "../../types/preferences";
import detailStyles from "./detail.module.css";

export function NextReleaseSection({ nextRelease, preferences }: { nextRelease: NextRelease; preferences: UserPreferences }) {
  if (!isNextReleaseAhead(nextRelease)) return null;
  const episode =
    nextRelease.season_number === null
      ? `에피소드 ${nextRelease.episode_number}`
      : `시즌 ${nextRelease.season_number} · 에피소드 ${nextRelease.episode_number}`;
  const schedule = formatNextRelease(nextRelease, preferences);
  const when = nextReleaseWhen(nextRelease);
  return (
    <DetailSection aria-label="다음 방영" className={detailStyles.factsSection}>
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
