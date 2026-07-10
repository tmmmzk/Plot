import type { MediaItem, TrackingRecord } from "../types";
import { latestRecord, posterMeta, progressPercent } from "../utils";

export function PosterShelf({
  title,
  items,
  records,
  onOpen
}: {
  title: string;
  items: MediaItem[];
  records: Record<string, TrackingRecord[]>;
  onOpen: (mediaId: string) => void;
}) {
  if (!items.length) {
    return null;
  }

  return (
    <section className="posterShelf">
      <h2>{title}</h2>
      <div className="posterRail">
        {items.map((item) => (
          <PosterCard item={item} key={item.id} record={latestRecord(records[item.id] ?? [])} onOpen={() => onOpen(item.id)} />
        ))}
      </div>
    </section>
  );
}

export function PosterCard({ item, record, onOpen }: { item: MediaItem; record?: TrackingRecord; onOpen: () => void }) {
  const progress = progressPercent(item, record);

  return (
    <button className="posterCard" onClick={onOpen} type="button">
      <span className="posterArtwork">
        <img alt={`${item.title} 포스터`} loading="lazy" src={item.posterUrl} />
        {progress > 0 && (
          <span className="posterProgress" aria-label={`${Math.round(progress)}% 진행`}>
            <span style={{ inlineSize: `${progress}%` }} />
          </span>
        )}
      </span>
      <strong>{item.title}</strong>
      <span>{posterMeta(item, record)}</span>
    </button>
  );
}

export function PageHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="pageHeading">
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </header>
  );
}

export function EmptyState({ children }: { children: string }) {
  return <p className="emptyState">{children}</p>;
}
