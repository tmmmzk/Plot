import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import type { ReactNode } from "react";

import { PageHeading } from "../components/MediaCards";
import { mediaTypeLabel, mediaTypes, statusLabels, statusOrder } from "../constants";
import type { LibraryState, MediaItem, MediaType, TrackingRecord, TrackingStatus } from "../types";
import { latestRecord, progressLabel } from "../utils";

const mediaColors: Record<MediaType, string> = {
  movie: "#55616d",
  tv: "#6d7985",
  anime: "#84909a",
  manga: "#9ca6ae",
  game: "#b1b8be",
  book: "#c7cccf"
};

const statusColors: Record<TrackingStatus, string> = {
  planned: "#b7aa91",
  in_progress: "#778a9c",
  completed: "#7d9182",
  paused: "#a4a4a4",
  dropped: "#a68383"
};

export default function StatsScreen({ library, state }: { library: MediaItem[]; state: LibraryState }) {
  const currentEntries = library.flatMap((item) => {
    const record = latestRecord(state.records[item.id] ?? []);
    return record ? [{ item, record }] : [];
  });
  const scoredEntries = library.flatMap((item) => {
    const record = [...(state.records[item.id] ?? [])]
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .find((entry) => entry.score !== null);
    return record ? [{ item, record }] : [];
  });
  const completed = currentEntries.filter(({ record }) => record.status === "completed").length;
  const averageScore = scoredEntries.length
    ? scoredEntries.reduce((total, { record }) => total + (record.score ?? 0), 0) / scoredEntries.length
    : 0;

  const mediaRatio = mediaTypes
    .map((type) => ({ key: type.value, name: type.label, value: library.filter((item) => item.mediaType === type.value).length }))
    .filter((item) => item.value > 0);
  const progressRatio = statusOrder
    .map((status) => ({ key: status, name: statusLabels[status], value: currentEntries.filter(({ record }) => record.status === status).length }))
    .filter((item) => item.value > 0);
  const mediaStatus = mediaTypes.map((type) => ({
    name: type.label,
    ...Object.fromEntries(
      statusOrder.map((status) => [status, currentEntries.filter(({ item, record }) => item.mediaType === type.value && record.status === status).length])
    )
  }));
  const scoreDistribution = Array.from({ length: 11 }, (_, score) => {
    return {
      score: String(score),
      ...Object.fromEntries(
        mediaTypes.map((type) => [
          type.value,
          scoredEntries.filter(({ item, record }) => item.mediaType === type.value && Math.round(record.score ?? 0) === score).length
        ])
      )
    };
  });
  const ranking = [...scoredEntries].sort((a, b) => (b.record.score ?? 0) - (a.record.score ?? 0));
  const timeline = library
    .flatMap((item) => (state.records[item.id] ?? []).map((record) => ({ item, record })))
    .sort((a, b) => Date.parse(b.record.updatedAt) - Date.parse(a.record.updatedAt))
    .slice(0, 12);

  return (
    <section className="pageScreen statsScreen">
      <PageHeading subtitle="현재 라이브러리 기준" title="통계" />

      <div className="statsCards">
        <StatCard label="전체 항목" value={String(library.length)} />
        <StatCard label="완료" value={`${completed} / ${library.length}`} />
        <StatCard label="평균 점수" value={averageScore ? `${averageScore.toFixed(1)} / 10` : "- / 10"} />
      </div>

      <div className="donutGrid">
        <ChartSection title="미디어 비율">
          <DonutChart colors={mediaColors} data={mediaRatio} />
        </ChartSection>
        <ChartSection title="진행 상황">
          <DonutChart colors={statusColors} data={progressRatio} />
        </ChartSection>
      </div>

      <ChartSection title="미디어 타입">
        <div className="wideChart">
          <ResponsiveContainer height="100%" width="100%">
            <BarChart data={mediaStatus} margin={{ top: 12, right: 8, left: -20, bottom: 0 }}>
              <XAxis axisLine={false} dataKey="name" tick={{ fill: "#727272", fontSize: 12 }} tickLine={false} />
              <YAxis allowDecimals={false} axisLine={false} tick={{ fill: "#727272", fontSize: 12 }} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgba(0,0,0,0.03)" }} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12, paddingTop: 14 }} />
              {statusOrder.map((status) => (
                <Bar dataKey={status} fill={statusColors[status]} key={status} name={statusLabels[status]} stackId="status" />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartSection>

      <ChartSection title="점수 분포">
        <div className="wideChart">
          <ResponsiveContainer height="100%" width="100%">
            <BarChart data={scoreDistribution} margin={{ top: 12, right: 8, left: -20, bottom: 0 }}>
              <XAxis axisLine={false} dataKey="score" tick={{ fill: "#727272", fontSize: 12 }} tickLine={false} />
              <YAxis allowDecimals={false} axisLine={false} tick={{ fill: "#727272", fontSize: 12 }} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "rgba(0,0,0,0.03)" }} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12, paddingTop: 14 }} />
              {mediaTypes.map((type) => (
                <Bar dataKey={type.value} fill={mediaColors[type.value]} key={type.value} name={type.label} stackId="media" />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartSection>

      <section className="rankingSection statsSectionBlock">
        <h2>점수 랭킹</h2>
        {!ranking.length && <p className="emptyState">점수가 등록된 항목이 없어요</p>}
        <div className="rankingList">
          {ranking.map(({ item, record }, index) => (
            <article className="rankingRow" key={item.id}>
              <span className="rankingNumber">{index + 1}</span>
              <img alt="" src={item.posterUrl} />
              <div>
                <strong>{item.title}</strong>
                <span>{mediaTypeLabel(item.mediaType)}</span>
              </div>
              <em>{record.score?.toFixed(1)}</em>
            </article>
          ))}
        </div>
      </section>

      <section className="timelineSection statsSectionBlock">
        <h2>최근 활동</h2>
        {!timeline.length && <p className="emptyState">최근 활동이 없어요</p>}
        <div className="activityTimeline">
          {timeline.map(({ item, record }) => (
            <TimelineItem item={item} key={`${item.id}:${record.id}`} record={record} />
          ))}
        </div>
      </section>
    </section>
  );
}

const tooltipStyle = {
  border: "none",
  borderRadius: 12,
  boxShadow: "0 12px 30px rgba(0,0,0,0.08)",
  fontSize: 12,
  fontWeight: 500
};

function StatCard({ label, value }: { label: string; value: string }) {
  return <article className="statCard"><span>{label}</span><strong>{value}</strong></article>;
}

function ChartSection({ children, title }: { children: ReactNode; title: string }) {
  return <section className="chartSection statsSectionBlock"><h2>{title}</h2>{children}</section>;
}

function DonutChart({
  colors,
  data
}: {
  colors: Record<string, string>;
  data: Array<{ key: string; name: string; value: number }>;
}) {
  if (!data.length) {
    return <p className="emptyState">표시할 데이터가 없어요</p>;
  }
  return (
    <div className="donutChart">
      <ResponsiveContainer height="100%" width="100%">
        <PieChart>
          <Pie data={data} dataKey="value" innerRadius="55%" nameKey="name" outerRadius="82%" paddingAngle={2} stroke="none">
            {data.map((entry) => <Cell fill={colors[entry.key] ?? "#cccccc"} key={entry.key} />)}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} />
          <Legend iconType="circle" layout="vertical" verticalAlign="middle" wrapperStyle={{ fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

function TimelineItem({ item, record }: { item: MediaItem; record: TrackingRecord }) {
  const detail = record.status === "completed" ? `점수 ${record.score ?? "없음"}` : progressLabel(item, record);
  return (
    <article className="timelineItem">
      <span className="timelineDot" style={{ background: statusColors[record.status] }} />
      <time>{new Date(record.updatedAt).toLocaleDateString("ko-KR")}</time>
      <div><strong>{item.title}</strong><span>{statusLabels[record.status]} · {detail}</span></div>
    </article>
  );
}
