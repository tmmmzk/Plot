import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCalendarDays,
  faCircleNotch,
  faHourglassHalf,
  faHouse,
  faMagnifyingGlass,
  faPenToSquare,
  faPlus,
  faStar
} from "@fortawesome/free-solid-svg-icons";
import { type CSSProperties, type FormEvent, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { addToLibrary, getLibraryItem, getMe, listLibrary, login as loginUser, register, searchMedia, updateLibraryItem } from "./api";
import type { CharacterCredit, LibraryItem, MediaType, SearchResult } from "./types";

type Screen =
  | { kind: "home" }
  | { kind: "category"; mediaType: MediaType }
  | { kind: "detail"; entryId: number }
  | { kind: "search"; query: string; mediaType: MediaType | "" };
type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";

const mediaTypes: Array<{ value: MediaType; label: string }> = [
  { value: "movie", label: "영화" },
  { value: "tv", label: "TV" },
  { value: "anime", label: "애니메이션" },
  { value: "manga", label: "만화" },
  { value: "game", label: "게임" },
  { value: "book", label: "도서" }
];

const statusLabels: Record<TrackingStatus, string> = {
  planned: "계획됨",
  in_progress: "진행 중",
  completed: "완료",
  paused: "중단",
  dropped: "그만둠"
};

const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];

const mediaFormatLabels: Record<string, string> = {
  TV: "TV 시리즈",
  TV_SHORT: "단편 TV",
  MOVIE: "극장판",
  SPECIAL: "스페셜",
  OVA: "OVA",
  ONA: "ONA",
  MUSIC: "뮤직",
  MANGA: "만화",
  NOVEL: "소설",
  ONE_SHOT: "단편"
};

const mediaStatusLabels: Record<string, string> = {
  FINISHED: "완결",
  RELEASING: "방영 중",
  NOT_YET_RELEASED: "방영 예정",
  CANCELLED: "취소됨",
  HIATUS: "휴재"
};

const sourceLabels: Record<string, string> = {
  ORIGINAL: "오리지널",
  MANGA: "만화 원작",
  LIGHT_NOVEL: "라이트 노벨 원작",
  VISUAL_NOVEL: "비주얼 노벨 원작",
  VIDEO_GAME: "게임 원작",
  NOVEL: "소설 원작",
  WEB_NOVEL: "웹소설 원작",
  GAME: "게임 원작",
  COMIC: "코믹 원작",
  OTHER: "기타"
};

const providerNames: Record<string, string> = {
  tmdb: "TMDB",
  anilist: "AniList",
  igdb: "IGDB",
  "kakao-books": "Kakao Books",
  "naver-books": "Naver Books",
  "open-library": "Open Library"
};

const characterRoleLabels: Record<string, string> = {
  MAIN: "Main",
  SUPPORTING: "Supporting",
  BACKGROUND: "Background"
};

function App() {
  const meQuery = useQuery({ queryKey: ["me"], queryFn: getMe });
  const libraryQuery = useQuery({ queryKey: ["library"], queryFn: listLibrary, enabled: !!meQuery.data });
  const [screen, setScreen] = useState<Screen>({ kind: "home" });

  if (meQuery.isLoading) {
    return <BootScreen />;
  }

  if (meQuery.error || !meQuery.data) {
    return <AuthScreen />;
  }

  const library = libraryQuery.data ?? [];
  const counts = getMediaCounts(library);
  const openDetail = (entryId: number) => setScreen({ kind: "detail", entryId });
  const detailMediaType = screen.kind === "detail" ? library.find((item) => item.id === screen.entryId)?.media_type : "";
  const activeSearchMediaType =
    screen.kind === "category"
      ? screen.mediaType
      : screen.kind === "search"
        ? screen.mediaType
        : mediaTypes.some((type) => type.value === detailMediaType)
          ? (detailMediaType as MediaType)
          : "";

  return (
    <div className="appShell">
      <aside className="sidebar" aria-label="Trackit navigation">
        <button className="brandButton" onClick={() => setScreen({ kind: "home" })} type="button">
          Trackit
        </button>

        <nav className="navBlock" aria-label="주요 화면">
          <button className={screen.kind === "home" ? "navRow active" : "navRow"} onClick={() => setScreen({ kind: "home" })} type="button">
            <FontAwesomeIcon icon={faHouse} />
            <span>홈</span>
          </button>
        </nav>

        <nav className="navBlock categoryBlock" aria-label="카테고리">
          {mediaTypes.map((type) => (
            <button
              className={screen.kind === "category" && screen.mediaType === type.value ? "navRow categoryRow active" : "navRow categoryRow"}
              key={type.value}
              onClick={() => setScreen({ kind: "category", mediaType: type.value })}
              type="button"
            >
              <span>{type.label}</span>
              <em>{counts[type.value] ?? 0}</em>
            </button>
          ))}
        </nav>
      </aside>

      <main className={screen.kind === "detail" ? "workspace detailWorkspace" : "workspace"}>
        <TopSearchBar
          activeMediaType={activeSearchMediaType}
          initialQuery={screen.kind === "search" ? screen.query : ""}
          onSearch={(query, mediaType) => setScreen({ kind: "search", query, mediaType })}
        />
        <div className={screen.kind === "detail" ? "screenFrame detailFrame" : "screenFrame"}>
          {screen.kind === "home" && <HomeScreen library={library} loading={libraryQuery.isLoading} onOpenDetail={openDetail} />}
          {screen.kind === "category" && (
            <CategoryScreen library={library} loading={libraryQuery.isLoading} mediaType={screen.mediaType} onOpenDetail={openDetail} />
          )}
          {screen.kind === "search" && (
            <SearchScreen library={library} mediaType={screen.mediaType} query={screen.query} onOpenDetail={openDetail} />
          )}
          {screen.kind === "detail" && <DetailScreen entryId={screen.entryId} />}
        </div>
      </main>
    </div>
  );
}

function TopSearchBar({
  activeMediaType,
  initialQuery,
  onSearch
}: {
  activeMediaType: MediaType | "";
  initialQuery: string;
  onSearch: (query: string, mediaType: MediaType | "") => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [mediaType, setMediaType] = useState<MediaType | "">(activeMediaType);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    setMediaType(activeMediaType);
  }, [activeMediaType]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed) {
      onSearch(trimmed, mediaType);
    }
  };

  const scopeLabel = mediaType ? getMediaTypeLabel(mediaType) : "전체";

  return (
    <section className="topSearchShell">
      <form className="topSearchBar" role="search" onSubmit={submit}>
        <FontAwesomeIcon icon={faMagnifyingGlass} />
        <input
          aria-label="작품 검색"
          placeholder={`${scopeLabel} 검색`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label="검색 범위"
          className="searchScope"
          value={mediaType}
          onChange={(event) => setMediaType(event.target.value as MediaType | "")}
        >
          <option value="">전체</option>
          {mediaTypes.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
      </form>
    </section>
  );
}

function BootScreen() {
  return (
    <main className="bootScreen">
      <FontAwesomeIcon icon={faCircleNotch} spin />
    </main>
  );
}

function AuthScreen() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const authMutation = useMutation({
    mutationFn: () => (mode === "login" ? loginUser(username, password) : register(username, email, password)),
    onSuccess: (user) => queryClient.setQueryData(["me"], user)
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    authMutation.mutate();
  };

  return (
    <main className="authScreen">
      <section className="authPanel">
        <div className="authTitle">
          <h1>Trackit</h1>
          <p>보던 것과 볼 것을 한 곳에 정리합니다.</p>
        </div>

        <div className="segmentedControl">
          <button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")} type="button">
            로그인
          </button>
          <button className={mode === "register" ? "active" : ""} onClick={() => setMode("register")} type="button">
            가입
          </button>
        </div>

        <form className="formStack" onSubmit={submit}>
          <label>
            사용자 이름
            <input autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
          </label>
          {mode === "register" && (
            <label>
              이메일
              <input autoComplete="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
          )}
          <label>
            비밀번호
            <input
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>

          {authMutation.error && <Notice tone="danger">{authMutation.error.message}</Notice>}

          <button className="primaryButton" disabled={authMutation.isPending} type="submit">
            {mode === "login" ? "로그인" : "계정 만들기"}
          </button>
        </form>
      </section>
    </main>
  );
}

function HomeScreen({ library, loading, onOpenDetail }: { library: LibraryItem[]; loading: boolean; onOpenDetail: (entryId: number) => void }) {
  const inProgress = library.filter((item) => item.status === "in_progress");
  const planned = library.filter((item) => item.status === "planned");
  const recent = [...library].sort((a, b) => dateTime(b.updated_at) - dateTime(a.updated_at)).slice(0, 12);

  return (
    <section className="pageFlow homeScreen">
      <PageHeading title="홈" />
      {loading && <Notice>라이브러리를 불러오는 중입니다</Notice>}
      {!loading && !library.length && <Notice>아무런 항목도 없어요</Notice>}
      {!loading && !!inProgress.length && (
        <PosterShelf emptyLabel="" items={inProgress} loading={false} title="시청 중" onOpenDetail={onOpenDetail} />
      )}
      {!loading && !!planned.length && <PosterShelf emptyLabel="" items={planned} loading={false} title="계획됨" onOpenDetail={onOpenDetail} />}
      {!loading && !!recent.length && <PosterShelf emptyLabel="" items={recent} loading={false} title="최근 업데이트" onOpenDetail={onOpenDetail} />}
    </section>
  );
}

function CategoryScreen({
  library,
  loading,
  mediaType,
  onOpenDetail
}: {
  library: LibraryItem[];
  loading: boolean;
  mediaType: MediaType;
  onOpenDetail: (entryId: number) => void;
}) {
  const filtered = library.filter((item) => item.media_type === mediaType);
  const groups = statusOrder
    .map((status) => ({
      status,
      title: statusLabels[status],
      items: filtered.filter((item) => item.status === status)
    }))
    .filter((group) => group.items.length);

  return (
    <section className="pageFlow">
      <PageHeading subtitle={`${filtered.length}개 항목`} title={getMediaTypeLabel(mediaType)} />
      {loading && <Notice>라이브러리를 불러오는 중입니다.</Notice>}
      {!loading && !filtered.length && <Notice>아직 항목이 없습니다</Notice>}
      {groups.map((group) => (
        <PosterShelf emptyLabel="" items={group.items} key={group.status} loading={false} title={group.title} onOpenDetail={onOpenDetail} />
      ))}
    </section>
  );
}

function SearchScreen({
  query,
  mediaType,
  library,
  onOpenDetail
}: {
  query: string;
  mediaType: MediaType | "";
  library: LibraryItem[];
  onOpenDetail: (entryId: number) => void;
}) {
  const queryClient = useQueryClient();
  const searchQuery = useQuery({
    queryKey: ["search", query, mediaType],
    queryFn: () => searchMedia(query, mediaType),
    enabled: !!query
  });

  const addMutation = useMutation({
    mutationFn: (result: SearchResult) =>
      addToLibrary({
        ...result,
        status: "planned",
        progress: 0,
        total: result.total,
        score: null,
        repeats: 1,
        started_on: null,
        finished_on: null,
        notes: ""
      }),
    onSuccess: (entry) => {
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.setQueryData(["library", entry.id], entry);
      onOpenDetail(entry.id);
    }
  });

  const results = searchQuery.data?.results ?? [];
  const scopeLabel = mediaType ? getMediaTypeLabel(mediaType) : "전체";

  return (
    <section className="pageFlow searchScreen">
      <PageHeading subtitle={`${scopeLabel} 검색 · ${results.length}개 결과`} title={query} />
      {searchQuery.isLoading && <Notice>검색 중입니다</Notice>}
      {searchQuery.error && <Notice tone="danger">{searchQuery.error.message}</Notice>}
      {!!searchQuery.data?.problems.length && (
        <Notice>{searchQuery.data.problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !results.length && <Notice>검색 결과가 없습니다</Notice>}
      {!!results.length && (
        <div className="searchPageGrid">
          {results.map((result) => {
            const existing = library.find(
              (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
            );
            return (
              <article className="searchResultCard" key={`${result.provider_key}:${result.provider_id}:${result.media_type}`}>
                <button
                  className="searchCardPoster"
                  onClick={() => {
                    if (existing) {
                      onOpenDetail(existing.id);
                    }
                  }}
                  type="button"
                >
                  {result.poster_url ? <img alt="" loading="lazy" src={result.poster_url} /> : <span>{getMediaTypeLabel(result.media_type)}</span>}
                </button>
                <div className="searchCardCopy">
                  <strong>{result.title}</strong>
                  <span>{[result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}</span>
                </div>
                <button
                  className="searchCardAction"
                  disabled={addMutation.isPending}
                  onClick={() => {
                    if (existing) {
                      onOpenDetail(existing.id);
                      return;
                    }
                    addMutation.mutate(result);
                  }}
                  type="button"
                >
                  {!existing && <FontAwesomeIcon icon={faPlus} />}
                  {existing ? "열기" : "추가"}
                </button>
              </article>
            );
          })}
        </div>
      )}
      {addMutation.error && <Notice tone="danger">{addMutation.error.message}</Notice>}
    </section>
  );
}

function PageHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="pageHeading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
    </header>
  );
}

function PosterShelf({
  title,
  items,
  loading,
  emptyLabel,
  onOpenDetail
}: {
  title: string;
  items: LibraryItem[];
  loading: boolean;
  emptyLabel: string;
  onOpenDetail: (entryId: number) => void;
}) {
  return (
    <section className="posterShelf">
      <h2>{title}</h2>
      {loading && <Notice>불러오는 중입니다.</Notice>}
      {!loading && !items.length && emptyLabel && <Notice>{emptyLabel}</Notice>}
      {!loading && !!items.length && (
        <div className="posterRail">
          {items.map((item) => (
            <PosterCard item={item} key={item.id} onOpen={() => onOpenDetail(item.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

function PosterCard({ item, onOpen }: { item: LibraryItem; onOpen: () => void }) {
  const progress = getProgressPercent(item);

  return (
    <button className="posterCard" onClick={onOpen} type="button">
      <span className="posterImage">
        {item.poster_url ? <img alt="" loading="lazy" src={item.poster_url} /> : <span>{getMediaTypeLabel(item.media_type).slice(0, 2)}</span>}
        {progress > 0 && (
          <span className="posterProgress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </span>
        )}
      </span>
      <span className="posterTitle">{item.title}</span>
      <span className="posterMeta">{getShortProgress(item)}</span>
    </button>
  );
}

function DetailScreen({ entryId }: { entryId: number }) {
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LibraryItem | null>(null);
  const itemQuery = useQuery({ queryKey: ["library", entryId], queryFn: () => getLibraryItem(entryId) });
  const libraryQuery = useQuery({ queryKey: ["library"], queryFn: listLibrary });

  const item = itemQuery.data;
  const related = useMemo(() => {
    if (!item) {
      return [];
    }
    const all = libraryQuery.data ?? [];
    const entries = all.filter((entry) => entry.media_id === item.media_id);
    if (!entries.some((entry) => entry.id === item.id)) {
      entries.push(item);
    }
    return sortTrackingEntries(entries);
  }, [item, libraryQuery.data]);

  if (itemQuery.isLoading) {
    return (
      <section className="pageFlow">
        <Notice>상세 정보를 불러오는 중입니다.</Notice>
      </section>
    );
  }

  if (itemQuery.error || !item) {
    return (
      <section className="pageFlow">
        <Notice tone="danger">{itemQuery.error?.message ?? "상세 정보를 불러오지 못했습니다."}</Notice>
      </section>
    );
  }

  const heroImage = item.backdrop_url || item.poster_url;
  const latest = [...related].sort((a, b) => dateTime(b.updated_at) - dateTime(a.updated_at))[0] ?? item;
  const detailRows = getDetailRows(item);
  const characters = item.characters ?? [];
  const heroStyle = heroImage
    ? ({
        "--hero-image": `url(${JSON.stringify(heroImage)})`
      } as CSSProperties)
    : undefined;

  return (
    <section className="detailScreen">
      <div className="detailHero" style={heroStyle}>
        <div className="detailCopy">
          <h1>{item.title}</h1>
          {item.original_title && <p>{item.original_title}</p>}
          {!!item.genres.length && (
            <div className="chipList">
              {item.genres.slice(0, 5).map((genre) => (
                <span key={genre}>{genre}</span>
              ))}
            </div>
          )}
          {item.description && (
            <div className="synopsisBlock">
              <p className="synopsis">{item.description}</p>
              {item.description.length > 120 && (
                <button className="textButton" onClick={() => setSynopsisOpen(true)} type="button">
                  더보기
                </button>
              )}
            </div>
          )}
        </div>

        <StatusControls entry={latest} onEdit={() => setEditingEntry(latest)} />
      </div>

      <div className="detailGrid">
        <section className="recordsSection">
          <h2>시청 기록</h2>
          <div className="recordGrid">
            {related.map((entry) => (
              <article className="recordCard" key={entry.id}>
                <div className="recordHeader">
                  <strong>{getStatusLabel(entry.status)}</strong>
                  <button className="recordEditButton" aria-label="시청 기록 수정" onClick={() => setEditingEntry(entry)} type="button">
                    <FontAwesomeIcon icon={faPenToSquare} />
                  </button>
                </div>
                <span>
                  <FontAwesomeIcon icon={faCalendarDays} />
                  {formatDateRange(entry.started_on, entry.finished_on)}
                </span>
                {entry.status === "completed" ? (
                  <span>
                    <FontAwesomeIcon icon={faStar} />
                    {entry.score !== null ? entry.score : "점수 없음"}
                  </span>
                ) : (
                  <span>
                    <FontAwesomeIcon icon={faHourglassHalf} />
                    {getRecordProgressText(entry)}
                  </span>
                )}
              </article>
            ))}
          </div>
        </section>

        <section className="factsSection">
          <h2>상세</h2>
          <dl className="factList">
            {detailRows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <CharacterSection characters={characters} />
      </div>
      {synopsisOpen && <SynopsisDialog description={item.description} title={item.title} onClose={() => setSynopsisOpen(false)} />}
      {editingEntry && <TrackingEditDialog entry={editingEntry} onClose={() => setEditingEntry(null)} />}
    </section>
  );
}

function StatusControls({ entry, onEdit }: { entry: LibraryItem; onEdit: () => void }) {
  return (
    <div className="statusControls" aria-label="최근 시청 기록">
      <button className={`statusEditButton status-${entry.status}`} onClick={onEdit} type="button">
        <span>{getStatusLabel(entry.status)}</span>
        <FontAwesomeIcon icon={faPenToSquare} />
      </button>
    </div>
  );
}

function TrackingEditDialog({ entry, onClose }: { entry: LibraryItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const maxProgress = entry.total ?? undefined;
  const [status, setStatus] = useState<TrackingStatus>((entry.status as TrackingStatus) ?? "planned");
  const [progress, setProgress] = useState(String(entry.progress));
  const [score, setScore] = useState(entry.score === null ? "" : String(entry.score));
  const [startedOn, setStartedOn] = useState(entry.started_on ?? "");
  const [finishedOn, setFinishedOn] = useState(entry.finished_on ?? "");
  const [notes, setNotes] = useState(entry.notes ?? "");

  const mutation = useMutation({
    mutationFn: () =>
      updateLibraryItem(entry.id, {
        status,
        progress: clampNumber(Number(progress || 0), 0, maxProgress),
        score: score === "" ? null : clampNumber(Number(score), 0, 10),
        started_on: startedOn || null,
        finished_on: finishedOn || null,
        notes
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["library", updated.id], updated);
      queryClient.invalidateQueries({ queryKey: ["library"] });
      onClose();
    }
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate();
  };

  return (
    <div className="modalBackdrop" role="presentation" onClick={onClose}>
      <section className="trackingDialog" aria-modal="true" role="dialog" onClick={(event) => event.stopPropagation()}>
        <header>
          <h2>기록 편집</h2>
          <button onClick={onClose} type="button">
            닫기
          </button>
        </header>
        <form className="trackingForm" onSubmit={submit}>
          <label className="trackingStatusField">
            상태
            <select value={status} onChange={(event) => setStatus(event.target.value as TrackingStatus)}>
              {statusOrder.map((option) => (
                <option key={option} value={option}>
                  {getStatusLabel(option)}
                </option>
              ))}
            </select>
          </label>
          <label className="trackingProgressField">
            진행 상황
            <input
              max={maxProgress}
              min={0}
              type="number"
              value={progress}
              onChange={(event) => setProgress(event.target.value)}
            />
          </label>
          <label className="trackingScoreField">
            점수
            <input
              max={10}
              min={0}
              placeholder="0 - 10"
              step="0.1"
              type="number"
              value={score}
              onChange={(event) => setScore(event.target.value)}
            />
          </label>
          <label>
            시작 날짜
            <input type="date" value={startedOn} onChange={(event) => setStartedOn(event.target.value)} />
          </label>
          <label>
            종료 날짜
            <input type="date" value={finishedOn} onChange={(event) => setFinishedOn(event.target.value)} />
          </label>
          <label className="notesField">
            노트
            <textarea rows={5} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </label>
          {mutation.error && <Notice tone="danger">{mutation.error.message}</Notice>}
          <button className="primaryButton" disabled={mutation.isPending} type="submit">
            저장
          </button>
        </form>
      </section>
    </div>
  );
}

function SynopsisDialog({ title, description, onClose }: { title: string; description: string; onClose: () => void }) {
  return (
    <div className="modalBackdrop" role="presentation" onClick={onClose}>
      <section className="synopsisDialog" aria-modal="true" role="dialog" onClick={(event) => event.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button onClick={onClose} type="button">
            닫기
          </button>
        </header>
        <p>{description}</p>
      </section>
    </div>
  );
}

function CharacterSection({ characters }: { characters: CharacterCredit[] }) {
  return (
    <section className="characterSection">
      <h2>캐릭터</h2>
      {!characters.length && <Notice>캐릭터 정보가 없습니다</Notice>}
      {!!characters.length && (
        <div className="characterList">
          {characters.map((character) => (
            <article className="characterItem" key={`${character.name}:${character.voice_actor_name}`}>
              <Avatar imageUrl={character.image_url} label={character.name} />
              <div className="characterCopy">
                <strong>{character.name}</strong>
                <span>{characterRoleLabels[character.role] ?? character.role}</span>
                {character.voice_actor_name && <em>VA: {character.voice_actor_name}</em>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function Avatar({ imageUrl, label }: { imageUrl: string; label: string }) {
  return (
    <span className="avatarImage">
      {imageUrl ? <img alt="" loading="lazy" src={imageUrl} /> : <span>{label.slice(0, 1)}</span>}
    </span>
  );
}

function Notice({ children, tone = "default" }: { children: string; tone?: "default" | "danger" }) {
  return <div className={tone === "danger" ? "notice danger" : "notice"}>{children}</div>;
}

function getMediaCounts(library: LibraryItem[]) {
  return mediaTypes.reduce<Record<string, number>>((counts, type) => {
    counts[type.value] = library.filter((item) => item.media_type === type.value).length;
    return counts;
  }, {});
}

function getMediaTypeLabel(mediaType: string) {
  return mediaTypes.find((type) => type.value === mediaType)?.label ?? mediaType;
}

function getStatusLabel(status: string) {
  return statusLabels[status as TrackingStatus] ?? status;
}

function getProgressUnit(mediaType: string) {
  if (mediaType === "anime" || mediaType === "tv") {
    return "에피소드";
  }
  if (mediaType === "manga") {
    return "챕터";
  }
  if (mediaType === "book") {
    return "페이지";
  }
  return "진행";
}

function getProgressText(item: LibraryItem) {
  const unit = getProgressUnit(item.media_type);
  if (item.total !== null) {
    return `${unit} ${item.progress} / ${item.total}`;
  }
  return `${unit} ${item.progress}`;
}

function getRecordProgressText(item: LibraryItem) {
  if (item.total !== null) {
    return `${item.progress} / ${item.total}`;
  }
  return `${item.progress}`;
}

function getShortProgress(item: LibraryItem) {
  if (item.status === "planned" && item.progress === 0) {
    return statusLabels.planned;
  }
  if (item.status === "completed") {
    return item.score !== null ? `완료 · ${item.score}` : "완료";
  }
  return getProgressText(item);
}

function getProgressPercent(item: LibraryItem) {
  if (!item.total) {
    return item.status === "completed" ? 100 : 0;
  }
  return Math.min(Math.max((item.progress / item.total) * 100, 0), 100);
}

function clampNumber(value: number, min: number, max?: number) {
  if (Number.isNaN(value)) {
    return min;
  }
  const upper = max ?? value;
  return Math.min(Math.max(value, min), upper);
}

function getDetailRows(item: LibraryItem): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    ["타입", getMediaTypeLabel(item.media_type)],
    ["방영 시작일", item.release_year ? `${item.release_year}` : ""],
    ["시즌", item.season_year ? `${item.season_year} ${getSeasonLabel(item.season)}`.trim() : getSeasonLabel(item.season)],
    ["방영 상태", mediaStatusLabels[item.media_status] ?? ""],
    ["형식", mediaFormatLabels[item.media_format] ?? ""],
    ["원작", sourceLabels[item.source] ?? ""],
    ["에피소드", item.total !== null ? `${item.total}` : ""],
    ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""],
    ["제작사", item.studios.slice(0, 3).join(", ")],
    ["평균 점수", item.average_score !== null ? `${item.average_score}` : ""],
    ["공급자", providerNames[item.provider] ?? item.provider]
  ];
  return rows.filter(([, value]) => value);
}

function getSeasonLabel(season: string) {
  const labels: Record<string, string> = {
    WINTER: "겨울",
    SPRING: "봄",
    SUMMER: "여름",
    FALL: "가을"
  };
  return labels[season] ?? "";
}

function formatDate(value: string | null) {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateRange(startedOn: string | null, finishedOn: string | null) {
  const started = formatDate(startedOn);
  const finished = formatDate(finishedOn);
  if (started && finished) {
    return `${started} ~ ${finished}`;
  }
  if (started) {
    return `${started} ~`;
  }
  if (finished) {
    return `~ ${finished}`;
  }
  return "날짜 없음";
}

function dateTime(value: string | null) {
  if (!value) {
    return 0;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function sortTrackingEntries(entries: LibraryItem[]) {
  return [...entries].sort((a, b) => {
    const repeats = Math.max(a.repeats, 1) - Math.max(b.repeats, 1);
    if (repeats !== 0) {
      return repeats;
    }
    return dateTime(a.created_at) - dateTime(b.created_at);
  });
}

export default App;
