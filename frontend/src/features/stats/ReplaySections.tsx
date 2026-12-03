import { countWord, useT } from "../../i18n";
import NumberFlow from "@number-flow/react";
import { type CSSProperties, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Tooltip } from "../../components/ui";
import type { TooltipTriggerProps } from "../../components/ui/Tooltip";
import { getGenreLabel, getCategoryLabel, sourceLabels } from "../../lib/mediaDefinitions";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import type { StatsReplay } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { ActivityGraph, formatWeekdayName, weeksCovering } from "../timeline/ActivityHeatmap";
import { Bars } from "./ReplayChart";
import { RecordingHours } from "./ReplayHours";
import {
  animeSeasons, categoryView, difference, releaseColumns, replayDuration, type ReplayRecord, replaySentence
} from "./replayModel";
import { cx } from "../../lib/cx";
import styles from "./replay.module.css";

/**
 * A line cut short with an ellipsis, its whole text in the native tooltip. Unlike OverflowText it measures nothing: a
 * year's page holds dozens of these, and measuring each one forced the page's layout again and again on every change of
 * year.
 */
function Clipped({ as: Tag = "span", children, className = "" }: { as?: "span" | "strong"; children: string; className?: string }) {
  return <Tag className={cx(styles.clipped, className)} title={children}>{children}</Tag>;
}

export type ReplayWorks = {
  get: (mediaId: number | null) => LibraryRecord | undefined;
  open: (row: LibraryRecord) => void;
};

type Language = UserPreferences["language"];

function ReplaySection({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className={styles.section}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** A work's poster; it opens the work. One without its title beside it names the work in a tooltip. */
function WorkPoster({ className = "", row, titled = true, works }: { className?: string; row: LibraryRecord; titled?: boolean; works: ReplayWorks }) {
  const t = useT();
  const { item } = row;
  // A poster that fails to load shows the category instead of a broken image; one that loads fades in over the blank.
  const [failed, setFailed] = useState("");
  const [loaded, setLoaded] = useState("");
  const poster = (triggerProps?: TooltipTriggerProps) => (
    <button
      {...triggerProps}
      aria-label={t("common.posterCards.openDetail", { title: item.title })}
      className={cx(styles.poster, className)}
      onClick={() => {
        triggerProps?.onClick?.();
        works.open(row);
      }}
      type="button"
    >
      {item.images.poster.url && failed !== item.images.poster.url
        ? (
          <img
            alt=""
            className={loaded === item.images.poster.url ? styles.isLoaded : undefined}
            decoding="async"
            loading="lazy"
            onError={() => setFailed(item.images.poster.url)}
            onLoad={() => setLoaded(item.images.poster.url)}
            src={item.images.poster.url}
          />
        )
        : <span>{getCategoryLabel(t, item.classification.effective).slice(0, 2)}</span>}
    </button>
  );
  return titled ? poster() : <Tooltip announce={false} content={item.title}>{poster}</Tooltip>;
}

/** A work as a small poster and its title, with a line under it. */
function WorkLine({ children, mediaId, works }: { children?: ReactNode; mediaId: number | null; works: ReplayWorks }) {
  const row = works.get(mediaId);
  if (!row) return null;
  return (
    <div className={styles.workLine}>
      <WorkPoster key={row.item.id} row={row} works={works} />
      <div>
        <Clipped as="strong">{row.item.title}</Clipped>
        {children && <span>{children}</span>}
      </div>
    </div>
  );
}

/** A few works as a pile of slightly tilted posters, as the sign-in poster picker lays them out; the first in front. */
function PosterPile({ mediaIds, works }: { mediaIds: number[]; works: ReplayWorks }) {
  const rows = mediaIds.flatMap((id) => works.get(id) ?? []).slice(0, 3);
  if (!rows.length) return null;
  return (
    <div className={styles.pile} style={{ "--pile-count": rows.length } as CSSProperties}>
      {rows.map((row, index) => (
        // The pile's last slot lies on top, nearest the text.
        <span key={row.item.id} style={{ "--pile-slot": rows.length - 1 - index, "--pile-tilt": `${((row.item.id * 7) % 13 - 6) * 0.35}deg` } as CSSProperties}>
          <WorkPoster row={row} titled={rows.length === 1} works={works} />
        </span>
      ))}
    </div>
  );
}

/** Works as a row of posters with their titles under them. */
function PosterRow({ mediaIds, works }: { mediaIds: number[]; works: ReplayWorks }) {
  return (
    <ol className={styles.posterRow}>
      {mediaIds.flatMap((id) => {
        const row = works.get(id);
        return row ? [(
          <li key={id}>
            <WorkPoster row={row} works={works} />
            <Clipped as="span">{row.item.title}</Clipped>
          </li>
        )] : [];
      })}
    </ol>
  );
}

/** The change from last year under a number; without one its line stays empty, so a year without last year's numbers
keeps the same height and the page under it does not jump. */
function Delta({ value }: { value: string | null }) {
  if (!value) return <span aria-hidden="true" className={styles.delta}>{"\u00a0"}</span>;
  return <span className={cx(styles.delta, value.includes("-") ? styles.isDown : "")}>{value}</span>;
}

/** A number that rolls to its next value when the year changes, as the year in the title does. */
function RollingNumber({ language, value, maximumFractionDigits = 0 }: { language: Language; value: number; maximumFractionDigits?: number }) {
  return (
    <NumberFlow
      format={{ maximumFractionDigits }}
      isolate
      locales={language}
      opacityTiming={numberFlowOpacityTiming}
      spinTiming={numberFlowTransformTiming}
      transformTiming={numberFlowTransformTiming}
      value={value}
      willChange
    />
  );
}

/** The year in one sentence, and the three numbers it comes to beside last year's. */
export function ReplayHero({ language, replay }: { language: Language; replay: StatsReplay }) {
  const t = useT();
  const time = replayDuration(t, replay.recorded_minutes, language);
  const before = replay.previous;
  const sentence = replaySentence(t, replay, replay.year === new Date().getFullYear(), language);
  const beforeHours = before && replayDuration(t, before.recorded_minutes, language);
  return (
    <section aria-label={t("stats.hero.summary", { year: replay.year })} className={styles.hero}>
      <p className={styles.heroSentence}>{sentence}</p>
      {(replay.completed_count > 0 || replay.activity.active_days > 0) && (
        <dl className={styles.heroNumbers}>
          <div>
            <dt>{t("stats.hero.completed")}</dt>
            <dd><strong><RollingNumber language={language} value={replay.completed_count} /></strong>{countWord(t("stats.units.work"), replay.completed_count)}</dd>
            <Delta value={difference(t, replay.completed_count, before?.completed_count, language)} />
          </div>
          <div>
            <dt>{t("stats.hero.activeDays")}</dt>
            <dd><strong><RollingNumber language={language} value={replay.activity.active_days} /></strong>{t("lists.rules.dayUnit")}</dd>
            <Delta value={difference(t, replay.activity.active_days, before?.active_days, language)} />
          </div>
          {time.value > 0 && (
            <div>
              {/* Progress times runtime, and some runtimes come from one episode, so this is an estimate. */}
              <dt>{t("stats.hero.estimatedTime")}</dt>
              <dd><strong><RollingNumber language={language} value={time.value} /></strong>{time.unit}</dd>
              <Delta value={beforeHours && beforeHours.unit === time.unit ? difference(t, time.value, beforeHours.value, language) : null} />
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

export function TopWorksSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const t = useT();
  const rows = replay.top_works.flatMap((work) => {
    const row = works.get(work.media_id);
    return row ? [{ row, count: work.activity_count }] : [];
  });
  if (!rows.length) return null;
  const [first, ...rest] = rows;
  return (
    <ReplaySection title={t("stats.topWorks.title")}>
      <div className={styles.top}>
        <WorkPoster className={styles.isFirst} key={first.row.item.id} row={first.row} works={works} />
        <div className={styles.topCopy}>
          <span className={styles.topRank}>{t("detail.rating.rank", { rank: 1 })}</span>
          <strong>{first.row.item.title}</strong>
          <span>{t("stats.topWorks.activity", { count: first.count })}</span>
        </div>
        {rest.length > 0 && (
          <ol className={styles.runnersUp}>
            {rest.map(({ row, count }, index) => (
              <li key={row.item.id}>
                <WorkPoster row={row} works={works} />
                <span className={styles.runnerRank}>{t("detail.rating.rank", { rank: index + 2 })}</span>
                <Clipped as="strong">{row.item.title}</Clipped>
                <span>{t("stats.topWorks.activity", { count })}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </ReplaySection>
  );
}

/** The months as their works' posters over bars of their activity, each naming its numbers on hover, and the year's
moments under them. */
type MonthsSectionProps = {
  formatDay: (value: string) => string;
  formatMonth: (value: string, width: "long" | "short") => string;
  replay: StatsReplay;
  works: ReplayWorks;
};

export function MonthsSection({ formatDay, formatMonth, replay, works }: MonthsSectionProps) {
  const t = useT();
  const [shown, setShown] = useState<string | null>(null);
  if (!replay.months.some((month) => month.activity_count)) return null;
  // Square roots, so a quiet month still shows beside a busy one.
  const most = Math.sqrt(Math.max(...replay.months.map((month) => month.activity_count), 1));
  const { binge, busiest_day: busiestDay, busiest_month: busiest, first_finished: first, last_finished: last } = replay.highlights;
  const busiestRow = replay.months.find((month) => month.month === busiest);
  const today = new Date();
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  return (
    <ReplaySection title={t("stats.months.title")}>
      {busiestRow && (
        <p className={styles.lead}>
          {t("stats.months.busiest", { month: formatMonth(busiestRow.month, "long") })}
          <span>{t("stats.months.activityDetail", {
            count: busiestRow.activity_count,
            busiestDay: busiestDay ? t("stats.months.busiestDay", { date: formatDay(busiestDay.date), count: busiestDay.count }) : ""
          })}</span>
        </p>
      )}
      <ol className={styles.months} onMouseLeave={() => setShown(null)}>
        {replay.months.map((month) => {
          const row = works.get(month.media_id);
          const state = month.month === busiest ? styles.isBusiest : month.month > thisMonth ? styles.isAhead : undefined;
          const name = formatMonth(month.month, "short");
          return (
            <li
              aria-label={t("stats.months.activityLabel", { name, count: month.activity_count })}
              className={state}
              key={month.month}
              onBlur={() => setShown(null)}
              onFocus={() => setShown(month.month)}
              onMouseEnter={() => setShown(month.month)}
              tabIndex={0}
            >
              <div className={styles.monthPoster}>{row && <WorkPoster key={row.item.id} row={row} works={works} />}</div>
              <span className={styles.monthBar} style={{ blockSize: `${Math.round((Math.sqrt(month.activity_count) / most) * 100)}%` }} />
              <span className={styles.monthLabel}>{name}</span>
              {shown === month.month && (
                <span className={styles.tooltip} role="tooltip">
                  <b>{name}</b>
                  <span>{t("stats.months.counts", { activities: month.activity_count, works: month.work_count })}</span>
                  {month.episode_count > 0 && <span>{t("stats.months.episodes", { count: month.episode_count })}</span>}
                  {row && <span>{row.item.title}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {(first || binge) && (
        <dl className={styles.facts}>
          {first && <div><dt>{t("stats.months.first", { date: formatDay(first.date) })}</dt><dd><WorkLine mediaId={first.media_id} works={works} /></dd></div>}
          {last && last.media_id !== first?.media_id && <div><dt>{t("stats.months.last", { date: formatDay(last.date) })}</dt><dd><WorkLine mediaId={last.media_id} works={works} /></dd></div>}
          {binge && (
            <div>
              <dt>{t("stats.months.binge", { date: formatDay(binge.date) })}</dt>
              <dd><WorkLine mediaId={binge.media_id} works={works}>{t("stats.months.bingeEpisodes", { count: binge.episodes })}</WorkLine></dd>
            </div>
          )}
        </dl>
      )}
    </ReplaySection>
  );
}

/** The year's records: each one's works as a pile of posters beside what it is and its number. */
export function RecordsSection({ records, works }: { records: ReplayRecord[]; works: ReplayWorks }) {
  const t = useT();
  // Nine fill three rows on a wide screen.
  const shown = records.filter((record) => record.mediaIds.some((id) => works.get(id))).slice(0, 9);
  if (!shown.length) return null;
  return (
    <ReplaySection title={t("stats.records.title")}>
      <ul className={styles.records}>
        {shown.map((record) => {
          const titles = record.mediaIds.flatMap((id) => works.get(id)?.item.title ?? []);
          const named = titles.slice(0, 2).join(", ") + (titles.length > 2 ? t("stats.records.moreTitles", { count: titles.length - 2 }) : "");
          return (
            <li key={record.key}>
              <PosterPile mediaIds={record.mediaIds} works={works} />
              <div className={styles.recordBody}>
                <span>{record.sentence}</span>
                <p className={styles.recordValue}>
                  {/* A change of score reads as two numbers; the arrow between them stays small. */}
                  <strong>{typeof record.value === "string" ? record.value : <>{record.value[0]}<i>→</i>{record.value[1]}</>}</strong>
                  {record.unit}
                </p>
                <Clipped as="span" className={styles.recordTitle}>{record.detail ? `${named} · ${record.detail}` : named}</Clipped>
              </div>
            </li>
          );
        })}
      </ul>
    </ReplaySection>
  );
}

// Posters shown of the works scored ten; the rest are counted.
const perfectPosters = 12;

/** The user's scores against everyone's, when the server found enough to compare: each work as two dots on a line from 0
to 10, and the user's spread. Then the works scored ten. */
export function VersusSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const t = useT();
  const { average_gap: gap, gaps, perfect, score_counts: scores } = replay.versus;
  const perfectShown = perfect.filter((id) => works.get(id));
  if (gap === null && !perfectShown.length) return null;
  const rest = perfectShown.length - perfectPosters;
  return (
    <ReplaySection title={t("stats.versus.title")}>
      {gap !== null && <Versus gap={gap} gaps={gaps} replay={replay} scores={scores} works={works} />}
      {perfectShown.length > 0 && (
        <div className={styles.perfect}>
          <p className={styles.lead}>{t("stats.versus.perfect", { count: perfectShown.length })}</p>
          <PosterRow mediaIds={perfectShown.slice(0, perfectPosters)} works={works} />
          {rest > 0 && <span className={styles.more}>{t("stats.versus.more", { count: rest })}</span>}
        </div>
      )}
    </ReplaySection>
  );
}

function Versus({ gap, gaps, replay, scores, works }: {
  gap: number;
  gaps: StatsReplay["versus"]["gaps"];
  replay: StatsReplay;
  scores: StatsReplay["versus"]["score_counts"];
  works: ReplayWorks;
}) {
  const t = useT();
  const headline = gap >= 0.1
    ? t("stats.versus.generous", { gap: gap.toFixed(1) })
    : gap <= -0.1 ? t("stats.versus.harsh", { gap: Math.abs(gap).toFixed(1) }) : t("stats.versus.same");
  const counts = new Map(scores.map((row) => [row.score_point, row.count]));
  const average = Math.round(replay.average_score ?? -1);
  return (
    <>
      <div className={styles.versusHead}>
        <div className={styles.lead}>
          {headline}
          <p className={styles.legend}><span className={styles.isMe}>{t("stats.versus.me")}</span><span className={styles.isAll}>{t("stats.versus.providerAverage")}</span></p>
        </div>
        <figure className={styles.scores}>
          <Bars
            data={Array.from({ length: 11 }, (_, point) => ({ label: String(point), value: counts.get(point) ?? 0, highlight: point === average }))}
            height={64}
            unit={t("stats.units.work")}
          />
        </figure>
      </div>
      <ul className={styles.gaps}>
        {gaps.flatMap((work) => {
          const row = works.get(work.media_id);
          if (!row) return [];
          const [low, high] = [Math.min(work.score, work.provider_score), Math.max(work.score, work.provider_score)];
          return [(
            <li key={work.media_id}>
              <WorkPoster row={row} works={works} />
              <div className={styles.gapBody}>
                <Clipped as="strong">{row.item.title}</Clipped>
                <div
                  aria-label={t("stats.versus.scoreLabel", { me: work.score.toFixed(1), all: work.provider_score.toFixed(1) })}
                  className={styles.gapTrack}
                  role="img"
                  style={{ "--from": `${low * 10}%`, "--to": `${high * 10}%`, "--me": `${work.score * 10}%`, "--all": `${work.provider_score * 10}%` } as CSSProperties}
                  title={t("stats.versus.scoreTitle", { me: work.score.toFixed(1), all: work.provider_score.toFixed(1) })}
                >
                  <span className={styles.gapSpan} />
                  <span className={styles.gapAll} />
                  <span className={styles.gapMe} />
                </div>
              </div>
              <span className={styles.gapNumbers}><b>{work.score.toFixed(1)}</b> / {work.provider_score.toFixed(1)}</span>
            </li>
          )];
        })}
      </ul>
    </>
  );
}

/** How old the year's works were: their release years as bars up to the year, the split of new and older works, the
oldest and the quickest new one, and the anime seasons followed. */
export function ErasSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const t = useT();
  const { anime_seasons: seasons, average_age: age, new_count: fresh, old_count: old, oldest, quickest_new: quickest } = replay.eras;
  const columns = releaseColumns(replay);
  if (!columns.length) return null;
  return (
    <ReplaySection title={t("stats.eras.title")}>
      <div className={styles.erasHead}>
        <p className={styles.lead}>
          {age !== null ? t("stats.eras.averageAge", { age: age.toFixed(1) }) : t("stats.eras.workTime")}
          <span>{fresh ? t("stats.eras.newWorks", { year: replay.year, fresh }) : t("stats.eras.noNewWorks", { year: replay.year })}</span>
        </p>
        {fresh + old > 0 && (
          <div aria-label={t("stats.eras.splitLabel", { fresh, old })} className={styles.split} role="img">
            {fresh > 0 && <span style={{ flexGrow: fresh }}>{t("stats.eras.newCount", { count: fresh })}</span>}
            {old > 0 && <span style={{ flexGrow: old }}>{t("stats.eras.oldCount", { count: old })}</span>}
          </div>
        )}
      </div>
      <Bars
        data={columns.map((column) => ({
          label: column.from === column.to ? `${column.from}` : t("common.format.numberRange", { min: column.from, max: String(column.to).slice(2) }),
          value: column.count,
          highlight: column.to === replay.year
        }))}
        height={110}
        unit={t("stats.units.work")}
      />
      {(oldest || quickest || seasons.length > 0) && (
        <dl className={styles.facts}>
          {oldest && (
            <div>
              <dt>{t("stats.eras.oldest")}</dt>
              <dd><WorkLine mediaId={oldest.media_id} works={works}>{t("stats.eras.releaseYear", { year: oldest.release_year })}</WorkLine></dd>
            </div>
          )}
          {quickest && (
            <div>
              <dt>{t("stats.eras.quickest")}</dt>
              <dd><WorkLine mediaId={quickest.media_id} works={works}>{quickest.days ? t("stats.eras.quickestDays", { days: quickest.days }) : t("stats.eras.quickestToday")}</WorkLine></dd>
            </div>
          )}
          {seasons.length > 0 && (
            <div>
              <dt>{t("stats.eras.animeSeasons", { year: replay.year })}</dt>
              <dd className={styles.seasons}>
                {animeSeasons(t).map(({ className, key, name }) => {
                  const count = seasons.find((season) => season.season === key)?.count ?? 0;
                  return (
                    <span className={cx(styles[className], count > 0 && styles.isSeen)} key={key}>
                      <strong>{count}</strong>{name}
                    </span>
                  );
                })}
              </dd>
            </div>
          )}
        </dl>
      )}
    </ReplaySection>
  );
}

/** One kind of what the year's works share, five at most: the first with its works' posters, the rest as bars beside
it. */
function TasteList({ mediaIds = [], rows, title, works }: { mediaIds?: number[]; rows: { key: string; count: number }[]; title: string; works: ReplayWorks }) {
  const t = useT();
  if (!rows.length) return null;
  const [first, ...rest] = rows;
  return (
    <div className={styles.tasteList}>
      <h3>{title}</h3>
      <div className={styles.tasteFirst}>
        <PosterPile mediaIds={mediaIds} works={works} />
        <div>
          <Clipped as="strong">{first.key}</Clipped>
          <span>{t("stats.taste.workCount", { count: first.count })}</span>
        </div>
      </div>
      {rest.length > 0 && (
        <ol>
          {rest.map((row) => (
            <li key={row.key}>
              <Clipped>{row.key}</Clipped>
              <span className={styles.tasteBar}><span style={{ inlineSize: `${(row.count / first.count) * 100}%` }} /></span>
              <span>{t("stats.taste.workCount", { count: row.count })}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * Each category's share of the works finished, as bars like the taste lists' measured against the largest, and how many
 * points it moved since last year when there are enough to set beside it.
 */
function CategoryBars({ grown, rows }: Pick<NonNullable<ReturnType<typeof categoryView>>, "grown" | "rows">) {
  const t = useT();
  const most = Math.max(...rows.map((row) => row.share));
  const percent = (share: number) => Math.round(share * 100);
  return (
    <ol className={rows[0].previousShare === null ? styles.categories : cx(styles.categories, styles.isCompared)}>
      {rows.map((row) => {
        const change = row.previousShare === null ? null : percent(row.share) - percent(row.previousShare);
        return (
          <li className={row.key === grown ? styles.isGrown : undefined} key={row.key} title={row.previous === null ? t("stats.taste.workCount", { count: row.count }) : t("stats.taste.comparison", { count: row.count, previous: row.previous })}>
            <Clipped>{row.label}</Clipped>
            <span className={styles.tasteBar}>{row.share > 0 && <span style={{ inlineSize: `${(row.share / most) * 100}%` }} />}</span>
            <span>{percent(row.share)}%</span>
            {change !== null && <span>{t("stats.taste.pointChange", { value: `${change > 0 ? "+" : change < 0 ? "−" : ""}${Math.abs(change)}` })}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** What the year's works share most, by category beside last year, genre, studio, creator and source, and what the year
met for the first time. */
export function TasteSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const t = useT();
  const {
    creators, genres, leader_works: leaders, new_creators: newCreators, new_genres: newGenres, new_studios: newStudios, sources, studios
  } = replay.taste;
  const finished = categoryView(t, replay.taste, (value) => getCategoryLabel(t, value));
  if (!finished && !genres.length && !studios.length && !creators.length && !sources.length) return null;
  const firsts = [
    { label: t("lists.rules.genre"), keys: newGenres.map((value) => getGenreLabel(t, value)) },
    { label: t("stats.taste.studio"), keys: newStudios.slice(0, 3) },
    { label: t("stats.taste.creator"), keys: newCreators.slice(0, 3) }
  ].filter((first) => first.keys.length > 0);
  return (
    <ReplaySection title={t("stats.taste.title")}>
      {finished && (
        <div className={styles.categoriesHead}>
          <p className={styles.lead}>{finished.lead}</p>
          <CategoryBars grown={finished.grown} rows={finished.rows} />
        </div>
      )}
      <div className={styles.taste}>
        <TasteList mediaIds={leaders.genres} rows={genres.map((row) => ({ ...row, key: getGenreLabel(t, row.key) }))} title={t("lists.rules.genre")} works={works} />
        <TasteList mediaIds={leaders.studios} rows={studios} title={t("stats.taste.studio")} works={works} />
        <TasteList mediaIds={leaders.creators} rows={creators} title={t("stats.taste.creator")} works={works} />
        <TasteList mediaIds={leaders.sources} rows={sources.map((row) => ({ ...row, key: sourceLabels(t)[row.key] ?? row.key }))} title={t("detail.metadata.original")} works={works} />
      </div>
      {firsts.length > 0 && (
        <div className={styles.firsts}>
          <h3>{t("stats.taste.firsts")}</h3>
          <dl>
            {firsts.map((first) => (
              <div key={first.label}>
                <dt>{first.label}</dt>
                <dd>{first.keys.join(", ")}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </ReplaySection>
  );
}

/**
 * The weeks' cell size that fills the panel: the year's 53 or 54 columns after the 30px weekday labels and their 8px
 * gap, 3px apart, between 10 and 18px. Set only when the panel's width or the weeks change; sizing the cells with a
 * container query made every change on the page recompute all the cells' style and layout.
 */
function useHeatmapCells(shown: boolean, weeks: number) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let width = 0;
    const size = () => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      const cell = Math.floor(Math.min(18, Math.max(10, (width - 38 - (weeks - 1) * 3) / weeks)));
      element.style.setProperty("--replay-cell", `${cell}px`);
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown, weeks]);
  return ref;
}

/** The year as numbers, beside last year's, and its days of activity in its own color. */
export function NumbersSection({ cards, language, preferences, replay }: {
  cards: { amount: number; label: string; unit: string }[];
  language: Language;
  preferences: UserPreferences;
  replay: StatsReplay;
}) {
  const t = useT();
  const { activity } = replay;
  const heatmapRef = useHeatmapCells(activity.total_count > 0, weeksCovering(replay.start_date, replay.end_date, preferences.week_starts_on));
  // The graph lays out its weeks again only when the days change.
  const days = useMemo(() => ({ ...activity, end_date: replay.end_date, start_date: replay.start_date }), [activity, replay.end_date, replay.start_date]);
  if (!cards.length && !activity.total_count) return null;
  // The days of activity are in the summary at the top; here the streak leads, with the busiest weekday and the count.
  const weekday = activity.most_active_weekday === null ? null : formatWeekdayName(activity.most_active_weekday, language);
  const streak = activity.longest_streak > 1 ? activity.longest_streak : null;
  const total = t("stats.numbers.total", { count: activity.total_count.toLocaleString(language) });
  const lead = streak ? t("stats.numbers.streak", { streak }) : weekday ? t("stats.numbers.weekday", { weekday }) : t("stats.numbers.recorded", { total });
  const detail = [streak && weekday ? t("stats.numbers.busiestWeekday", { weekday }) : "", streak || weekday ? total : ""].filter(Boolean).join(" · ");
  return (
    <ReplaySection title={t("stats.numbers.title")}>
      {cards.length > 0 && (
        <dl className={styles.numbers}>
          {cards.map(({ amount, label, unit }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><strong>{amount.toLocaleString(language, { maximumFractionDigits: 1 })}</strong>{countWord(unit, amount)}</dd>
            </div>
          ))}
        </dl>
      )}
      {activity.total_count > 0 && (
        <div className={styles.heatmap} ref={heatmapRef}>
          <p className={styles.lead}>{lead}{detail && <span>{detail}</span>}</p>
          <ActivityGraph
            activity={days}
            label={t("stats.numbers.graphLabel", { year: replay.year, count: activity.total_count })}
            language={language}
            weekStartsOn={preferences.week_starts_on}
            wholeRange
          />
        </div>
      )}
      {activity.peak_hour !== null && <RecordingHours hours={activity.hours} peak={activity.peak_hour} />}
    </ReplaySection>
  );
}

/** What carries on past the year: works still under way and the lists made in it. */
export function ClosingSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const t = useT();
  const going = replay.still_going.filter((id) => works.get(id));
  const { lists } = replay;
  if (!going.length && !lists.count) return null;
  return (
    <ReplaySection title={t("stats.closing.title")}>
      <div className={cx(styles.closing, lists.count ? styles.hasLists : "")}>
        {going.length > 0 && (
          <div className={styles.going}>
            <p className={styles.lead}>{t("stats.closing.going", { count: going.length })}</p>
            <PosterRow mediaIds={going} works={works} />
          </div>
        )}
        {lists.count > 0 && (
          <div className={styles.listsMade}>
            <p className={styles.lead}>{t("stats.closing.lists", { count: lists.count })}</p>
            <ul>{lists.first.map((list) => <li key={list.id}>{list.title}</li>)}</ul>
            {lists.count > lists.first.length && <span>{t("stats.closing.more", { count: lists.count - lists.first.length })}</span>}
          </div>
        )}
      </div>
    </ReplaySection>
  );
}
