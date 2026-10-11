import { type CSSProperties, lazy, type ReactNode, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Tooltip } from "../../components/ui";
import type { TooltipTriggerProps } from "../../components/ui/Tooltip";
import { getMediaTypeLabel, sourceLabels } from "../../lib/mediaDefinitions";
import type { StatsReplay } from "../../types/activity";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { ActivityGraph, formatWeekdayName } from "../timeline/ActivityHeatmap";
import type { ReplayBar } from "./ReplayBars";
import { difference, releaseColumns, type ReplayRecord, seasonName } from "./replayModel";

const ReplayBars = lazy(() => import("./ReplayBars"));

function Bars({ data, height = 120, unit }: { data: ReplayBar[]; height?: number; unit: string }) {
  return (
    <Suspense fallback={<div className="replayBars" style={{ height }} />}>
      <ReplayBars data={data} height={height} unit={unit} />
    </Suspense>
  );
}

/**
 * A line cut short with an ellipsis, its whole text in the native tooltip. Unlike OverflowText it measures nothing: a
 * year's page holds dozens of these, and measuring each one forced the page's layout again and again on every change of
 * year.
 */
function Clipped({ as: Tag = "span", children, className = "" }: { as?: "span" | "strong"; children: string; className?: string }) {
  return <Tag className={`replayClipped ${className}`.trim()} title={children}>{children}</Tag>;
}

export type ReplayWorks = {
  get: (mediaId: number | null) => LibraryRecord | undefined;
  open: (row: LibraryRecord) => void;
};

type Locale = UserPreferences["locale"];

export function ReplaySection({ children, className = "", title }: { children: ReactNode; className?: string; title: string }) {
  return (
    <section className={`replaySection ${className}`.trim()}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** A work's poster; it opens the work. One without its title beside it names the work in a tooltip. */
function WorkPoster({ className = "", row, titled = true, works }: { className?: string; row: LibraryRecord; titled?: boolean; works: ReplayWorks }) {
  const { item } = row;
  // A poster that fails to load shows the category instead of a broken image.
  const [failed, setFailed] = useState("");
  const poster = (triggerProps?: TooltipTriggerProps) => (
    <button
      {...triggerProps}
      aria-label={`${item.title} 상세 보기`}
      className={`replayPoster ${className}`.trim()}
      onClick={() => {
        triggerProps?.onClick?.();
        works.open(row);
      }}
      type="button"
    >
      {item.images.poster.url && failed !== item.images.poster.url
        ? <img alt="" decoding="async" loading="lazy" onError={() => setFailed(item.images.poster.url)} src={item.images.poster.url} />
        : <span>{getMediaTypeLabel(item.classification.effective).slice(0, 2)}</span>}
    </button>
  );
  return titled ? poster() : <Tooltip announce={false} content={item.title}>{poster}</Tooltip>;
}

/** A work as a small poster and its title, with a line under it. */
function WorkLine({ children, mediaId, works }: { children?: ReactNode; mediaId: number | null; works: ReplayWorks }) {
  const row = works.get(mediaId);
  if (!row) return null;
  return (
    <div className="replayWorkLine">
      <WorkPoster row={row} works={works} />
      <div>
        <Clipped as="strong">{row.item.title}</Clipped>
        {children && <span>{children}</span>}
      </div>
    </div>
  );
}

/** A few works as a pile of slightly tilted posters, as the sign-in poster picker lays them out. */
function PosterPile({ mediaIds, works }: { mediaIds: number[]; works: ReplayWorks }) {
  const rows = mediaIds.flatMap((id) => works.get(id) ?? []).slice(0, 3);
  if (!rows.length) return null;
  return (
    <div className="replayPile" style={{ "--pile-count": rows.length } as CSSProperties}>
      {rows.map((row, slot) => (
        <span key={row.item.id} style={{ "--pile-slot": slot, "--pile-tilt": `${((row.item.id * 7) % 13 - 6) * 0.35}deg` } as CSSProperties}>
          <WorkPoster row={row} titled={rows.length === 1} works={works} />
        </span>
      ))}
    </div>
  );
}

function duration(minutes: number, locale: Locale) {
  return minutes >= 60
    ? { value: Math.round(minutes / 60), text: Math.round(minutes / 60).toLocaleString(locale), unit: "시간" }
    : { value: Math.round(minutes), text: Math.round(minutes).toLocaleString(locale), unit: "분" };
}

function Delta({ value }: { value: string | null }) {
  if (!value) return null;
  return <span className={`replayDelta${value.includes("-") ? " isDown" : ""}`}>{value}</span>;
}

/** The year in one sentence, and the three numbers it comes to beside last year's. */
export function ReplayHero({ locale, replay }: { locale: Locale; replay: StatsReplay }) {
  const time = duration(replay.recorded_minutes, locale);
  const before = replay.previous;
  const thisYear = replay.year === new Date().getFullYear();
  const when = thisYear ? "올해" : `${replay.year}년에`;
  const sentence = replay.completed_count
    ? `${when} ${replay.completed_count}편을 끝내고, ${time.text}${time.unit}을 보냈어요`
    : replay.activity.active_days
      ? `${when} ${replay.activity.active_days}일 동안 기록했어요`
      : thisYear ? "올해 남긴 기록이 아직 없어요" : `${replay.year}년에 남긴 기록이 없어요`;
  const beforeHours = before && duration(before.recorded_minutes, locale);
  return (
    <section aria-label={`${replay.year} 요약`} className="replayHero">
      <p className="replayHeroSentence">{sentence}</p>
      {(replay.completed_count > 0 || replay.activity.active_days > 0) && (
        <dl className="replayHeroNumbers">
          <div>
            <dt>끝낸 작품</dt>
            <dd><strong>{replay.completed_count.toLocaleString(locale)}</strong>편</dd>
            <Delta value={difference(replay.completed_count, before?.completed_count)} />
          </div>
          <div>
            <dt>활동한 날</dt>
            <dd><strong>{replay.activity.active_days.toLocaleString(locale)}</strong>일</dd>
            <Delta value={difference(replay.activity.active_days, before?.active_days)} />
          </div>
          <div>
            {/* Progress times runtime, and some runtimes come from one episode, so this is an estimate. */}
            <dt>추정 시간</dt>
            <dd><strong>{time.text}</strong>{time.unit}</dd>
            {beforeHours && beforeHours.unit === time.unit && <Delta value={difference(time.value, beforeHours.value)} />}
          </div>
        </dl>
      )}
    </section>
  );
}

export function TopWorksSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const rows = replay.top_works.flatMap((work) => {
    const row = works.get(work.media_id);
    return row ? [{ row, count: work.activity_count }] : [];
  });
  if (!rows.length) return null;
  const [first, ...rest] = rows;
  return (
    <ReplaySection className="replayTopSection" title="올해의 작품">
      <div className="replayTop">
        <WorkPoster className="isFirst" row={first.row} works={works} />
        <div className="replayTopCopy">
          <span className="replayTopRank">1위</span>
          <strong>{first.row.item.title}</strong>
          <span>활동 {first.count}건</span>
        </div>
        {rest.length > 0 && (
          <ol className="replayRunnersUp">
            {rest.map(({ row, count }, index) => (
              <li key={row.item.id}>
                <WorkPoster row={row} works={works} />
                <span className="replayRunnerRank">{index + 2}위</span>
                <Clipped as="strong">{row.item.title}</Clipped>
                <span>활동 {count}건</span>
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
export function MonthsSection({ formatDay, replay, works }: { formatDay: (value: string) => string; replay: StatsReplay; works: ReplayWorks }) {
  const [shown, setShown] = useState<string | null>(null);
  if (!replay.months.some((month) => month.activity_count)) return null;
  // Square roots, so a quiet month still shows beside a busy one.
  const most = Math.sqrt(Math.max(...replay.months.map((month) => month.activity_count), 1));
  const { binge, busiest_day: busiestDay, busiest_month: busiest, first_finished: first, last_finished: last } = replay.highlights;
  const busiestRow = replay.months.find((month) => month.month === busiest);
  const today = new Date();
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  return (
    <ReplaySection className="replayMonthsSection" title="한 해의 흐름">
      {busiestRow && (
        <p className="replayLead">
          {Number(busiestRow.month.slice(5))}월에 가장 바빴어요
          <span>활동 {busiestRow.activity_count}건{busiestDay && ` · 가장 바빴던 날은 ${formatDay(busiestDay.date)}(${busiestDay.count}건)`}</span>
        </p>
      )}
      <ol className="replayMonths" onMouseLeave={() => setShown(null)}>
        {replay.months.map((month) => {
          const row = works.get(month.media_id);
          const state = month.month === busiest ? "isBusiest" : month.month > thisMonth ? "isAhead" : undefined;
          const name = `${Number(month.month.slice(5))}월`;
          return (
            <li
              aria-label={`${name} 활동 ${month.activity_count}건`}
              className={state}
              key={month.month}
              onBlur={() => setShown(null)}
              onFocus={() => setShown(month.month)}
              onMouseEnter={() => setShown(month.month)}
              tabIndex={0}
            >
              <div className="replayMonthPoster">{row && <WorkPoster row={row} works={works} />}</div>
              <span className="replayMonthBar" style={{ blockSize: `${Math.round((Math.sqrt(month.activity_count) / most) * 100)}%` }} />
              <span className="replayMonthLabel">{name}</span>
              {shown === month.month && (
                <span className="replayTooltip" role="tooltip">
                  <b>{name}</b>
                  <span>활동 {month.activity_count}건 · 작품 {month.work_count}개</span>
                  {month.episode_count > 0 && <span>에피소드 {month.episode_count}화</span>}
                  {row && <span>{row.item.title}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {(first || binge) && (
        <dl className="replayFacts">
          {first && <div><dt>첫 작품 · {formatDay(first.date)}</dt><dd><WorkLine mediaId={first.media_id} works={works} /></dd></div>}
          {last && last.media_id !== first?.media_id && <div><dt>마지막 작품 · {formatDay(last.date)}</dt><dd><WorkLine mediaId={last.media_id} works={works} /></dd></div>}
          {binge && (
            <div>
              <dt>몰아본 날 · {formatDay(binge.date)}</dt>
              <dd><WorkLine mediaId={binge.media_id} works={works}>하루에 {binge.episodes}화</WorkLine></dd>
            </div>
          )}
        </dl>
      )}
    </ReplaySection>
  );
}

/** The year's records: each one's works as a pile of posters beside what it is and its number. */
export function RecordsSection({ records, works }: { records: ReplayRecord[]; works: ReplayWorks }) {
  const shown = records.filter((record) => record.mediaIds.some((id) => works.get(id))).slice(0, 6);
  if (!shown.length) return null;
  return (
    <ReplaySection title="올해의 기록들">
      <ul className="replayRecords">
        {shown.map((record) => {
          const titles = record.mediaIds.flatMap((id) => works.get(id)?.item.title ?? []);
          const named = titles.slice(0, 2).join(", ") + (titles.length > 2 ? ` 외 ${titles.length - 2}편` : "");
          return (
            <li key={record.key}>
              <PosterPile mediaIds={record.mediaIds} works={works} />
              <div className="replayRecordBody">
                <span>{record.sentence}</span>
                <p className="replayRecordValue">
                  {/* A change of score reads as two numbers; the arrow between them stays small. */}
                  <strong>{typeof record.value === "string" ? record.value : <>{record.value[0]}<i>→</i>{record.value[1]}</>}</strong>
                  {record.unit}
                </p>
                <Clipped as="span" className="replayRecordTitle">{record.detail ? `${named} · ${record.detail}` : named}</Clipped>
              </div>
            </li>
          );
        })}
      </ul>
    </ReplaySection>
  );
}

/** The user's scores against everyone's: each work as two dots on a line from 0 to 10, and the user's spread. */
export function VersusSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const { average_gap: gap, count, gaps, score_counts: scores } = replay.versus;
  if (!count || gap === null) return null;
  const headline = gap >= 0.1
    ? `남들보다 평균 ${gap.toFixed(1)}점 후하게 줬어요`
    : gap <= -0.1 ? `남들보다 평균 ${Math.abs(gap).toFixed(1)}점 짜게 줬어요` : "남들과 거의 같게 줬어요";
  const counts = new Map(scores.map((row) => [row.score_point, row.count]));
  const average = Math.round(replay.average_score ?? -1);
  return (
    <ReplaySection className="replayVersusSection" title="나 vs 모두">
      <div className="replayVersusHead">
        <div className="replayLead">
          {headline}
          <p className="replayLegend"><span className="isMe">나</span><span className="isAll">제공처 평균</span></p>
        </div>
        <figure className="replayScores">
          <figcaption>내 점수 분포 · 평균 {replay.average_score?.toFixed(1) ?? "-"}점</figcaption>
          <Bars
            data={Array.from({ length: 11 }, (_, point) => ({ label: String(point), value: counts.get(point) ?? 0, highlight: point === average }))}
            height={64}
            unit="편"
          />
        </figure>
      </div>
      <ul className="replayGaps">
        {gaps.slice(0, 5).flatMap((work) => {
          const row = works.get(work.media_id);
          if (!row) return [];
          const [low, high] = [Math.min(work.score, work.provider_score), Math.max(work.score, work.provider_score)];
          return [(
            <li key={work.media_id}>
              <WorkLine mediaId={work.media_id} works={works} />
              <div
                aria-label={`나 ${work.score.toFixed(1)}점, 모두 ${work.provider_score.toFixed(1)}점`}
                className="replayGapTrack"
                role="img"
                style={{ "--from": `${low * 10}%`, "--to": `${high * 10}%`, "--me": `${work.score * 10}%`, "--all": `${work.provider_score * 10}%` } as CSSProperties}
                title={`나 ${work.score.toFixed(1)} · 모두 ${work.provider_score.toFixed(1)}`}
              >
                <span className="replayGapSpan" />
                <span className="replayGapAll" />
                <span className="replayGapMe" />
              </div>
              <span className="replayGapNumbers"><b>{work.score.toFixed(1)}</b> / {work.provider_score.toFixed(1)}</span>
            </li>
          )];
        })}
      </ul>
    </ReplaySection>
  );
}

/** When the year's works came out, as dots along the years up to it. */
export function ErasSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const { anime_seasons: seasons, average_age: age, new_count: fresh, old_count: old, oldest, quickest_new: quickest } = replay.eras;
  const columns = releaseColumns(replay);
  if (!columns.length) return null;
  return (
    <ReplaySection className="replayErasSection" title="시간 여행">
      <div className="replayErasHead">
        <p className="replayLead">
          {age !== null ? `평균 ${age.toFixed(1)}년 전 작품을 봤어요` : "작품의 시간"}
          <span>{fresh ? `${replay.year}년에 나온 신작 ${fresh}편` : `${replay.year}년 신작은 없었어요`}</span>
        </p>
        {fresh + old > 0 && (
          <div aria-label={`신작 ${fresh}편, 구작 ${old}편`} className="replaySplit" role="img">
            {fresh > 0 && <span style={{ flexGrow: fresh }}>신작 {fresh}</span>}
            {old > 0 && <span style={{ flexGrow: old }}>구작 {old}</span>}
          </div>
        )}
      </div>
      <Bars
        data={columns.map((column) => ({
          label: column.from === column.to ? `${column.from}` : `${column.from}–${String(column.to).slice(2)}`,
          value: column.count,
          highlight: column.to === replay.year
        }))}
        height={110}
        unit="편"
      />
      {(oldest.length > 0 || quickest || seasons.length > 0) && (
        <dl className="replayFacts">
          {oldest.length > 0 && (
            <div>
              <dt>가장 오래된 작품</dt>
              <dd className="replayFactWorks">
                {oldest.map((work) => <WorkLine key={work.media_id} mediaId={work.media_id} works={works}>{work.release_year}년 작품</WorkLine>)}
              </dd>
            </div>
          )}
          {quickest && (
            <div>
              <dt>가장 빨리 본 신작</dt>
              <dd><WorkLine mediaId={quickest.media_id} works={works}>{quickest.days ? `공개 ${quickest.days}일 만에 봤어요` : "공개 당일에 봤어요"}</WorkLine></dd>
            </div>
          )}
          {seasons.length > 0 && (
            <div>
              <dt>{replay.year}년 분기 애니</dt>
              <dd className="replaySeasons">
                {["WINTER", "SPRING", "SUMMER", "FALL"].map((key) => {
                  const count = seasons.find((season) => season.season === key)?.count ?? 0;
                  return (
                    <span className={`is${key[0]}${key.slice(1).toLowerCase()}${count ? " isSeen" : ""}`} key={key}>
                      <strong>{count}</strong>{seasonName(key)}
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

/** One kind of what the year's works share, five at most, most first. */
function TasteList({ rows, title }: { rows: { key: string; count: number }[]; title: string }) {
  if (!rows.length) return null;
  return (
    <div className="replayTasteList">
      <h3>{title}</h3>
      <ol>
        {rows.map((row) => (
          <li key={row.key}>
            <Clipped>{row.key}</Clipped>
            <span>{row.count}편</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** What the year's works share most, by genre, studio, creator and source, and what the year met for the first time. */
export function TasteSection({ replay }: { replay: StatsReplay }) {
  const { creators, genres, new_creators: newCreators, new_genres: newGenres, new_studios: newStudios, sources, studios } = replay.taste;
  if (!genres.length && !studios.length && !creators.length && !sources.length) return null;
  const firsts = [
    { label: "장르", keys: newGenres },
    { label: "제작사", keys: newStudios.slice(0, 3) },
    { label: "감독·작가", keys: newCreators.slice(0, 3) }
  ].filter((first) => first.keys.length > 0);
  return (
    <ReplaySection className="replayTasteSection" title="취향">
      <div className="replayTaste">
        <TasteList rows={genres} title="장르" />
        <TasteList rows={studios} title="제작사" />
        <TasteList rows={creators} title="감독·작가" />
        <TasteList rows={sources.map((row) => ({ ...row, key: sourceLabels[row.key] ?? row.key }))} title="원작" />
      </div>
      {firsts.length > 0 && (
        <div className="replayFirsts">
          <h3>올해 처음 만났어요</h3>
          <dl>
            {firsts.map((first) => (
              <div key={first.label}>
                <dt>{first.label}</dt>
                <dd>{first.keys.join(" · ")}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </ReplaySection>
  );
}

/**
 * The weeks' cell size that fills the panel: 53 columns after the 30px weekday labels and their 8px gap, 3px apart,
 * between 10 and 18px. Set only when the panel's width changes; sizing the cells with a container query made every
 * change on the page recompute all 371 cells' style and layout.
 */
function useHeatmapCells(shown: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let width = 0;
    const size = () => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      const cell = Math.floor(Math.min(18, Math.max(10, (width - 38 - 52 * 3) / 53)));
      element.style.setProperty("--replay-cell", `${cell}px`);
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  return ref;
}

/** The year as numbers, beside last year's, and its days of activity in its own color. */
export function NumbersSection({ cards, locale, preferences, replay }: {
  cards: { amount: number; label: string; unit: string }[];
  locale: Locale;
  preferences: UserPreferences;
  replay: StatsReplay;
}) {
  const { activity } = replay;
  const heatmapRef = useHeatmapCells(activity.total_count > 0);
  // The graph lays out its weeks again only when the days change.
  const days = useMemo(() => ({ ...activity, end_date: replay.end_date, start_date: replay.start_date }), [activity, replay.end_date, replay.start_date]);
  if (!cards.length && !activity.total_count) return null;
  const facts = [
    `${activity.active_days.toLocaleString(locale)}일 활동`,
    activity.longest_streak > 1 ? `최장 ${activity.longest_streak}일 연속` : "",
    activity.most_active_weekday === null ? "" : `${formatWeekdayName(activity.most_active_weekday, locale)}에 가장 많이`
  ].filter(Boolean);
  return (
    <ReplaySection className="replayNumbersSection" title="숫자로 본 한 해">
      {cards.length > 0 && (
        <dl className="replayNumbers">
          {cards.map(({ amount, label, unit }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><strong>{amount.toLocaleString(locale, { maximumFractionDigits: 1 })}</strong>{unit}</dd>
            </div>
          ))}
        </dl>
      )}
      {activity.total_count > 0 && (
        <div className="replayHeatmap" ref={heatmapRef}>
          <p className="replayHeatmapFacts">{facts.join(" · ")}<span>활동 {activity.total_count.toLocaleString(locale)}건</span></p>
          <ActivityGraph
            activity={days}
            label={`${replay.year}년 동안 활동 ${activity.total_count}건을 표시한 그래프`}
            locale={locale}
            weekStartsOn={preferences.week_starts_on}
          />
        </div>
      )}
    </ReplaySection>
  );
}

/** What carries on past the year: works still under way and the lists made in it. */
export function ClosingSection({ replay, works }: { replay: StatsReplay; works: ReplayWorks }) {
  const going = replay.still_going.filter((id) => works.get(id));
  const { lists } = replay;
  if (!going.length && !lists.count) return null;
  return (
    <ReplaySection className="replayClosingSection" title="계속되는 이야기">
      <div className={`replayClosing${lists.count ? " hasLists" : ""}`}>
        {going.length > 0 && (
          <div className="replayGoing">
            <p className="replayLead">아직 {going.length}편과 함께하고 있어요<span>보는 중이거나 잠시 멈춘 작품</span></p>
            <ol>
              {going.map((id) => {
                const row = works.get(id)!;
                return (
                  <li key={id}>
                    <WorkPoster row={row} works={works} />
                    <Clipped as="span">{row.item.title}</Clipped>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        {lists.count > 0 && (
          <div className="replayListsMade">
            <p className="replayLead">리스트 {lists.count}개를 만들었어요<span>그해 새로 만든 리스트</span></p>
            <ul>{lists.titles.map((title) => <li key={title}>{title}</li>)}</ul>
            {lists.count > lists.titles.length && <span>외 {lists.count - lists.titles.length}개</span>}
          </div>
        )}
      </div>
    </ReplaySection>
  );
}
