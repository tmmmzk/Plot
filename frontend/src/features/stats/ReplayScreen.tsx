import NumberFlow from "@number-flow/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { memo, useDeferredValue, useId, useLayoutEffect, useMemo, useRef } from "react";

import { getStatsReplay } from "../../api/activity";
import { DitherBackdrop, plotColors } from "../../components/dither/DitherBackdrop";
import { useToast } from "../../components/feedback/Toast";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { queryKeys } from "../../lib/queryKeys";
import { libraryWorks, progressWords, replayPalette, replayRecords } from "./replayModel";
import * as sections from "./ReplaySections";
import type { ReplayWorks } from "./ReplaySections";
import type { StatsReplay } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { LoadingSpinner, Notice, PageHeading } from "../../components/ui";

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
export function ReplayScreen({ entriesById, onBack, onChangeYear, onOpenWork, preferences, year }: {
  entriesById: Map<number, LibraryRecord>;
  // Back in the browser's history, to the page before this one.
  onBack: () => void;
  // `replace` takes the place of the year asked for, as when going back to the one on show after it failed.
  onChangeYear: (year: number, replace?: boolean) => void;
  onOpenWork: (row: LibraryRecord) => void;
  preferences: UserPreferences;
  year: number;
}) {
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
  // The year chosen in the select, and the one on show then: choosing it added it to the history after that one.
  const chosen = useRef<{ from: number; to: number } | null>(null);
  useLayoutEffect(() => {
    if (replay) lastShown.current = replay.year;
  }, [replay]);
  useLayoutEffect(() => {
    const back = lastShown.current;
    if (!replayQuery.isError || back === null || back === year) return;
    showToast(`${year}년 Replay를 불러오지 못했어요`, "error");
    // A year chosen here goes back in the history to the year it was chosen from, so Back leaves Replay at once rather
    // than finding that year twice; one reached by Back or Forward has another page before it, so it is replaced.
    if (chosen.current?.to === year && chosen.current.from === back) onBack();
    else onChangeYear(back, true);
    chosen.current = null;
  }, [onBack, onChangeYear, replayQuery.isError, showToast, year]);
  const { locale } = preferences;
  const library = useMemo(() => libraryWorks(entriesById), [entriesById]);
  // The screen above hands a new opener each time it draws, as on every change of year; the works keep one that calls the
  // latest, so the parts given them draw again only when the library changes.
  const openWork = useRef(onOpenWork);
  useLayoutEffect(() => {
    openWork.current = onOpenWork;
  }, [onOpenWork]);
  const works: ReplayWorks = useMemo(() => ({ get: (id) => id === null ? undefined : library.get(id), open: (row) => openWork.current(row) }), [library]);
  const view = useMemo(() => replay && viewModel(replay, locale), [replay, locale]);
  const years = replay?.years.includes(year) ? replay.years : [year, ...(replay?.years ?? [])].sort((left, right) => right - left);

  return (
    <section className="pageScreen utilityPage statsPage replayPage">
      {/* Plot's own colors, as on the banner that opened the page, until the year's come and blend in. */}
      <DitherBackdrop colors={view?.palette ?? plotColors} />
      <PageHeading
        actions={(
          <label className="statsPanelsFilter" htmlFor={yearId}>
            <span className="srOnly">연도</span>
            <select
              aria-label="연도"
              id={yearId}
              onChange={(event) => {
                const next = Number(event.target.value);
                chosen.current = { from: shownYear, to: next };
                onChangeYear(next);
              }}
              value={year}
            >
              {years.map((option) => <option key={option} value={option}>{option}년</option>)}
            </select>
          </label>
        )}
        title={(
          <span aria-label={`${shownYear} Replay`} className="replayTitle">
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
      {replayQuery.isLoading && <div className="statsChartsLoading"><LoadingSpinner label="Replay 불러오는 중" /></div>}
      {replayQuery.error && <Notice state="error">{replayQuery.error.message}</Notice>}
      {replay && view && (
        <>
          <ReplayHero locale={locale} replay={replay} />
          <div className="replayGrid">
            <TopWorksSection replay={replay} works={works} />
            <MonthsSection formatDay={view.formatDay} replay={replay} works={works} />
            <RecordsSection records={view.records} works={works} />
            <VersusSection replay={replay} works={works} />
            <ErasSection replay={replay} works={works} />
            <TasteSection replay={replay} works={works} />
            <NumbersSection cards={view.progress} locale={locale} preferences={preferences} replay={replay} />
            <ClosingSection replay={replay} works={works} />
          </div>
        </>
      )}
    </section>
  );
}

function viewModel(replay: StatsReplay, locale: UserPreferences["locale"]) {
  const dayFormatter = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", timeZone: "UTC" });
  const palette = replayPalette(replay);
  const minutes = Math.round(replay.recorded_minutes);
  return {
    formatDay: (value: string) => dayFormatter.format(new Date(`${value}T00:00:00Z`)),
    palette,
    records: replayRecords(replay, locale),
    progress: [
      // Progress times runtime, and some runtimes come from one episode, so this is an estimate.
      ...(minutes ? [{ amount: minutes, label: "추정 활동 시간", unit: "분" }] : []),
      ...replay.progress.flatMap(({ amount, unit }) => {
        const words = progressWords[unit];
        return words ? [{ amount, ...words }] : [];
      })
    ]
  };
}
