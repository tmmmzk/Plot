import { useT, type Translate } from "../../i18n";
import NumberFlow from "@number-flow/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { memo, useDeferredValue, useId, useLayoutEffect, useMemo, useRef } from "react";

import { getStatsReplay } from "../../api/activity";
import { DitherBackdrop, plotColors } from "../../components/dither/DitherBackdrop";
import { useToast } from "../../components/feedback/Toast";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { queryKeys } from "../../lib/queryKeys";
import { progressWords, replayPalette, replayRecords } from "./replayModel";
import * as sections from "./ReplaySections";
import type { ReplayWorks } from "./ReplaySections";
import type { StatsReplay } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { LoadError, LoadingSpinner, PageHeading, PageScreen, Select } from "../../components/ui";
import { cx } from "../../lib/cx";
import statsStyles from "./stats.module.css";
import styles from "./replay.module.css";

// Each part draws again only when its own props change: the page also draws while another year is fetched and when it
// arrives, and drawing every chart and the heatmap again each time left the change of year stuttering at its end.
const ReplayHero = memo(sections.ReplayHero);
const TopWorksSection = memo(sections.TopWorksSection);
const MonthsSection = memo(sections.MonthsSection);
const RecordsSection = memo(sections.RecordsSection);
const VersusSection = memo(sections.VersusSection);
const ErasSection = memo(sections.ErasSection);
const TasteSection = memo(sections.TasteSection);
const NumbersSection = memo(sections.NumbersSection);
const ClosingSection = memo(sections.ClosingSection);

/** A year looked back on: what was finished, started and made in it. The stats screen shows the library as it is now. */
export function ReplayScreen({ onChangeYear, onOpenWork, preferences, year }: {
  // Takes the place of the year in the browser's history rather than adding one: the year is the page's filter, so Back
  // leaves Replay, and a year that failed to come never stays behind in the history.
  onChangeYear: (year: number) => void;
  onOpenWork: (row: LibraryRecord) => void;
  preferences: UserPreferences;
  year: number;
}) {
  const t = useT();
  const yearId = useId();
  // Replay is made of nearly everything the user keeps, so each visit asks again rather than every change naming it.
  const replayQuery = useQuery({
    queryKey: queryKeys.stats.replay(year), queryFn: () => getStatsReplay(year), placeholderData: keepPreviousData, refetchOnMount: "always"
  });
  // Another year's page is drawn in the background, so the year's number turns without waiting for it. Until it comes the
  // year on show stays, under its own number: the title follows the year shown, the select the year asked for.
  const replay = useDeferredValue(replayQuery.data);
  const shownYear = replay?.year ?? year;
  // Another year that cannot be had goes back to the one on show, rather than leaving it under the other's number. It goes
  // back before the page is drawn, so the failed year's error never flashes above the year on show.
  const { showToast } = useToast();
  const lastShown = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (replay) lastShown.current = replay.year;
  }, [replay]);
  useLayoutEffect(() => {
    const back = lastShown.current;
    if (!replayQuery.isError || back === null || back === year) return;
    showToast(t("stats.replay.loadFailed", { year }), "error");
    onChangeYear(back);
  }, [t, onChangeYear, replayQuery.isError, showToast, year]);
  const { language } = preferences;
  // The year's works come with it, each as the library row it is drawn by.
  const library = useMemo(() => new Map(replay?.works.map((row) => [row.item.id, row])), [replay]);
  // The screen above hands a new opener each time it draws, as on every change of year; the works keep one that calls the
  // latest, so the parts given them draw again only when the year on show does.
  const openWork = useRef(onOpenWork);
  useLayoutEffect(() => {
    openWork.current = onOpenWork;
  }, [onOpenWork]);
  const works: ReplayWorks = useMemo(() => ({ get: (id) => id === null ? undefined : library.get(id), open: (row) => openWork.current(row) }), [library]);
  const view = useMemo(() => replay && viewModel(t, replay, language), [t, replay, language]);
  const years = replay?.years.includes(year) ? replay.years : [year, ...(replay?.years ?? [])].sort((left, right) => right - left);

  return (
    <PageScreen className={cx(statsStyles.page, styles.page)} utility>
      {/* Plot's own colors, as on the banner that opened the page, until the year's come and blend in. */}
      <DitherBackdrop colors={view?.palette ?? plotColors} />
      <PageHeading
        actions={(
          <label className={statsStyles.filter} htmlFor={yearId}>
            <span className="srOnly">{t("stats.replay.year")}</span>
            <Select aria-label={t("stats.replay.year")} className={statsStyles.filterSelect} id={yearId} onChange={(event) => onChangeYear(Number(event.target.value))} value={year}>
              {years.map((option) => <option key={option} value={option}>{t("stats.replay.yearOption", { year: option })}</option>)}
            </Select>
          </label>
        )}
        title={(
          <span aria-label={`${shownYear} Replay`} className={styles.title}>
            <NumberFlow
              format={{ useGrouping: false }}
              opacityTiming={numberFlowOpacityTiming}
              spinTiming={numberFlowTransformTiming}
              transformTiming={numberFlowTransformTiming}
              value={shownYear}
            />
            <span aria-hidden="true">Replay</span>
          </span>
        )}
      />
      {replayQuery.isLoading && <div className={statsStyles.chartsLoading}><LoadingSpinner label={t("stats.replay.loading")} /></div>}
      {replayQuery.error && <LoadError disabled={replayQuery.isFetching} message={replayQuery.error.message} onRetry={() => void replayQuery.refetch()} />}
      {replay && view && (
        <>
          <ReplayHero language={language} replay={replay} />
          <div className={styles.grid}>
            <TopWorksSection replay={replay} works={works} />
            <MonthsSection formatDay={view.formatDay} formatMonth={view.formatMonth} replay={replay} works={works} />
            <RecordsSection records={view.records} works={works} />
            <VersusSection replay={replay} works={works} />
            <ErasSection replay={replay} works={works} />
            <TasteSection replay={replay} works={works} />
            <NumbersSection cards={view.progress} language={language} preferences={preferences} replay={replay} />
            <ClosingSection replay={replay} works={works} />
          </div>
        </>
      )}
    </PageScreen>
  );
}

function viewModel(t: Translate, replay: StatsReplay, language: UserPreferences["language"]) {
  const dayFormatter = new Intl.DateTimeFormat(language, { month: "long", day: "numeric", timeZone: "UTC" });
  const monthFormatters = {
    long: new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" }),
    short: new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" })
  };
  const palette = replayPalette(replay);
  const minutes = Math.round(replay.recorded_minutes);
  return {
    formatDay: (value: string) => dayFormatter.format(new Date(`${value}T00:00:00Z`)),
    // Only the month is named, so any year will do; a month key's year need not have four digits.
    formatMonth: (value: string, width: keyof typeof monthFormatters) =>
      monthFormatters[width].format(new Date(Date.UTC(2000, Number(value.slice(-2)) - 1, 1))),
    palette,
    records: replayRecords(t, replay, language),
    progress: [
      // Progress times runtime, and some runtimes come from one episode, so this is an estimate.
      ...(minutes ? [{ amount: minutes, label: t("stats.summary.estimatedTime"), unit: t("lists.rules.minuteUnit") }] : []),
      ...replay.progress.flatMap(({ amount, unit }) => {
        const words = progressWords(t)[unit];
        return words ? [{ amount, ...words }] : [];
      })
    ]
  };
}
