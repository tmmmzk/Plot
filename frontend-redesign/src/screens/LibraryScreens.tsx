import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus } from "@fortawesome/free-solid-svg-icons";

import { mediaTypeLabel, statusLabels, statusOrder } from "../constants";
import { EmptyState, PageHeading, PosterShelf } from "../components/MediaCards";
import type { LibraryState, MediaItem, MediaType, ProviderConfig } from "../types";
import { latestRecord } from "../utils";

type SharedProps = {
  library: MediaItem[];
  state: LibraryState;
  onOpen: (mediaId: string) => void;
};

export function HomeScreen({ library, state, onOpen }: SharedProps) {
  const inProgress = library.filter((item) => latestRecord(state.records[item.id] ?? [])?.status === "in_progress");
  const planned = library.filter((item) => latestRecord(state.records[item.id] ?? [])?.status === "planned");
  const hasHomeItems = inProgress.length + planned.length > 0;

  return (
    <section className="pageScreen">
      <PageHeading title="홈" />
      {!hasHomeItems && <EmptyState>아무런 항목도 없어요</EmptyState>}
      <PosterShelf items={inProgress} records={state.records} title="시청 중" onOpen={onOpen} />
      <PosterShelf items={planned} records={state.records} title="계획됨" onOpen={onOpen} />
    </section>
  );
}

export function CategoryScreen({ library, state, mediaType, onOpen }: SharedProps & { mediaType: MediaType }) {
  const items = library.filter((item) => item.mediaType === mediaType);

  return (
    <section className="pageScreen">
      <PageHeading subtitle={`${items.length}개 항목`} title={mediaTypeLabel(mediaType)} />
      {!items.length && <EmptyState>아무런 항목도 없어요</EmptyState>}
      {statusOrder.map((status) => (
        <PosterShelf
          items={items.filter((item) => latestRecord(state.records[item.id] ?? [])?.status === status)}
          key={status}
          records={state.records}
          title={statusLabels[status]}
          onOpen={onOpen}
        />
      ))}
    </section>
  );
}

export function SearchResultsScreen({
  catalog,
  library,
  mediaType,
  query,
  providers,
  onAdd,
  onOpen
}: {
  catalog: MediaItem[];
  library: MediaItem[];
  mediaType: MediaType | "";
  query: string;
  providers: ProviderConfig[];
  onAdd: (mediaId: string) => void;
  onOpen: (mediaId: string) => void;
}) {
  const normalized = query.toLocaleLowerCase();
  const providerMap = new Map(providers.map((provider) => [provider.key, provider]));
  const results = catalog
    .filter((item) => {
      const provider = providerMap.get(item.providerKey);
      const matchesScope = !mediaType || item.mediaType === mediaType;
      const terms = [item.title, item.originalTitle, ...item.genres].join(" ").toLocaleLowerCase();
      return Boolean(provider?.enabled && provider.mediaTypes.includes(item.mediaType)) && matchesScope && terms.includes(normalized);
    })
    .sort((a, b) => {
      const priority = (providerMap.get(a.providerKey)?.priority ?? 999) - (providerMap.get(b.providerKey)?.priority ?? 999);
      return priority || a.title.localeCompare(b.title, "ko");
    });
  const libraryIds = new Set(library.map((item) => item.id));

  return (
    <section className="pageScreen searchResultsScreen">
      <PageHeading subtitle={`${mediaTypeLabel(mediaType)} 검색 · ${results.length}개 결과`} title={query} />
      {!results.length && <EmptyState>검색 결과가 없어요</EmptyState>}
      <div className="searchGrid">
        {results.map((item) => {
          const exists = libraryIds.has(item.id);
          return (
            <article className="searchCard" key={item.id}>
              <button className="searchPoster" onClick={() => exists && onOpen(item.id)} type="button">
                <img alt={`${item.title} 포스터`} src={item.posterUrl} />
              </button>
              <strong title={item.title}>{item.title}</strong>
              <span title={`${item.originalTitle} · ${item.releaseYear} · ${item.providerName}`}>
                {item.originalTitle} · {item.releaseYear} · {item.providerName}
              </span>
              <button
                className="searchAction"
                onClick={() => {
                  if (exists) {
                    onOpen(item.id);
                    return;
                  }
                  onAdd(item.id);
                  onOpen(item.id);
                }}
                type="button"
              >
                {!exists && <FontAwesomeIcon icon={faPlus} />}
                {exists ? "열기" : "추가"}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
