import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  type DragEndEvent,
  useSensor,
  useSensors
} from "@dnd-kit/core";
import {
  arrayMove,
  sortableKeyboardCoordinates,
  SortableContext,
  useSortable,
  verticalListSortingStrategy
} from "@dnd-kit/sortable";
import { CSS as DndCss } from "@dnd-kit/utilities";
import NumberFlow from "@number-flow/react";
import {
  faCalendarDays,
  faArrowUpRightFromSquare,
  faArrowRightFromBracket,
  faBookmark,
  faCamera,
  faChartSimple,
  faCheck,
  faCircleNotch,
  faCircleQuestion,
  faChevronLeft,
  faChevronRight,
  faDownload,
  faEye,
  faEyeSlash,
  faFilm,
  faGamepad,
  faGear,
  faGripVertical,
  faHourglassHalf,
  faHouse,
  faKey,
  faBook,
  faBookOpen,
  faMagnifyingGlass,
  faPenToSquare,
  faPause,
  faPlay,
  faPlus,
  faRotate,
  faSliders,
  faStar,
  faTrashCan,
  faTv,
  faUpload,
  faUser,
  faWandMagicSparkles,
  faXmark
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useMutationState, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  ApiError,
  adjustLibraryProgress,
  changePassword,
  clearSearchCache,
  completeTwoFactorLogin,
  confirmTotpSetup,
  createEpisodeWatch,
  deleteAvatar,
  deleteEpisodeWatch,
  deletePasskey,
  deleteTrackingEvent,
  disableTotp,
  exportUserData,
  getCatalogDetail,
  getLibraryStructure,
  getPreferences,
  getLibraryItem,
  getMe,
  getSecurityStatus,
  healthcheckProvider,
  importUserData,
  listLibrary,
  listEpisodeWatches,
  listMediaEvents,
  listMediaTrackings,
  listProviders,
  login as loginUser,
  loginWithPasskey,
  logout,
  regenerateRecoveryCodes,
  register,
  registerPasskey,
  refreshLibraryItem,
  searchMedia,
  startTotpSetup,
  updatePreferences,
  updateProfile,
  updateProvider,
  uploadAvatar
} from "./api";
import { CLIENT_CACHE_TTL_MS, STABLE_MEDIA_CACHE_TTL_MS, clearClientImageCaches, mediaClientCacheTtl } from "./cache";
import { DialogFrame } from "./DialogFrame";
import { authModeFromLocation, detailScreenForItem, navigateToAuth, type SettingsTab, useScreenNavigation } from "./routing";
import type {
  CharacterCredit,
  EpisodeWatch,
  HomeSectionKey,
  HomeSectionPreference,
  LibraryItem,
  MediaMetadata,
  MediaStructure,
  MediaType,
  Provider,
  ProviderPatch,
  RelatedMedia,
  SearchResult,
  SecurityStatus,
  StructureItem,
  TotpSetup,
  TrackingEvent,
  User,
  UserPreferences,
  UserPreferencesPatch
} from "./types";
import { DragScrollRail } from "./DragScrollRail";
import StatsPanels, { StatsSummaryCards } from "./StatsPanels";
import { AddTrackingDialog, TrackingEditDialog } from "./TrackingDialogs";
import { useToast } from "./Toast";
import { ActionButton, FormField, IconButton, Notice, PageHeading, SettingsSection, Switch } from "./ui";

const numberFlowTransformTiming = {
  duration: 480,
  easing: "linear(0, 0.192 10%, 0.476 20%, 0.693 30%, 0.831 40%, 0.91 50%, 0.955 60%, 0.978 70%, 0.99 80%, 0.997 90%, 1)"
} as const;

const numberFlowOpacityTiming = {
  duration: 160,
  easing: "cubic-bezier(0.2, 0, 0, 1)"
} as const;

const StatsCharts = lazy(() => import("./StatsCharts"));
const AdminUsersPanel = lazy(() => import("./AdminUsers"));
const APP_VERSION = import.meta.env.VITE_APP_VERSION?.trim() || "development";
const providerUpdateMutationKey = ["provider", "update"] as const;
const providerHealthMutationKey = ["provider", "health"] as const;

type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";
type LibrarySort = "recent" | "title" | "release" | "progress";

const mediaTypes: Array<{ value: MediaType; label: string; icon: typeof faHouse }> = [
  { value: "movie", label: "영화", icon: faFilm },
  { value: "tv", label: "TV", icon: faTv },
  { value: "anime", label: "애니메이션", icon: faWandMagicSparkles },
  { value: "manga", label: "만화", icon: faBookOpen },
  { value: "game", label: "게임", icon: faGamepad },
  { value: "book", label: "도서", icon: faBook }
];

const mediaTypeLabels: Record<MediaType, string> = {
  movie: "영화",
  tv: "TV",
  anime: "애니메이션",
  manga: "만화",
  game: "게임",
  book: "도서",
  comic: "코믹",
  boardgame: "보드게임"
};

const statusLabels: Record<TrackingStatus, string> = {
  planned: "계획됨",
  in_progress: "진행 중",
  completed: "완료",
  paused: "중단",
  dropped: "그만둠"
};

const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];

const defaultPreferences: UserPreferences = {
  date_format: "yyyy-mm-dd",
  time_format: "24h",
  week_starts_on: "monday",
  locale: "ko-KR",
  set_finished_on_complete: true,
  set_started_on_progress: true,
  complete_all_tv_seasons: false,
  library_grouping: "status",
  duplicate_display: "latest",
  related_link_behavior: "internal",
  avatar_data_url: "",
  home_sections: [
    { key: "in_progress", limit: 12 },
    { key: "planned", limit: 12 },
    { key: "recent", limit: 12 }
  ]
};

const homeSectionOptions: Array<{ key: HomeSectionKey; label: string }> = [
  { key: "in_progress", label: "진행 중" },
  { key: "planned", label: "계획됨" },
  { key: "recent", label: "최근 업데이트" },
  { key: "completed", label: "최근 완료" },
  { key: "highly_rated", label: "높은 점수" },
  { key: "movie", label: "영화" },
  { key: "tv", label: "TV" },
  { key: "anime", label: "애니메이션" },
  { key: "manga", label: "만화" },
  { key: "game", label: "게임" },
  { key: "book", label: "도서" }
];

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
  "open-library": "Open Library",
  "national-library-korea": "국립중앙도서관"
};

const providerCredentialFields: Record<string, Array<{ key: string; label: string }>> = {
  tmdb: [
    { key: "api_key", label: "API 키" },
    { key: "access_token", label: "액세스 토큰" }
  ],
  igdb: [
    { key: "client_id", label: "Client ID" },
    { key: "client_secret", label: "Client Secret" },
    { key: "access_token", label: "액세스 토큰" }
  ],
  "kakao-books": [{ key: "rest_api_key", label: "REST API 키" }],
  "naver-books": [
    { key: "client_id", label: "Client ID" },
    { key: "client_secret", label: "Client Secret" }
  ],
  "national-library-korea": [{ key: "cert_key", label: "인증키" }]
};

const characterRoleLabels: Record<string, string> = {
  MAIN: "Main",
  SUPPORTING: "Supporting",
  BACKGROUND: "Background"
};

const emptyMediaMetadata: MediaMetadata = {
  description: "",
  backdrop_url: "",
  genres: [],
  media_format: "",
  media_status: "",
  source: "",
  studios: [],
  average_score: null,
  duration_minutes: null,
  season: "",
  season_year: null,
  characters: [],
  release_date: "",
  end_date: "",
  creators: [],
  publishers: [],
  platforms: [],
  language: "",
  isbn: "",
  episode_count: null,
  chapter_count: null,
  volume_count: null,
  page_count: null,
  time_to_beat_hastily_hours: null,
  time_to_beat_normally_hours: null,
  time_to_beat_completely_hours: null,
  time_to_beat_count: null,
  progress_unit: "item"
};

function App() {
  const meQuery = useQuery({ queryKey: ["me"], queryFn: getMe });
  const libraryQuery = useQuery({ queryKey: ["library"], queryFn: listLibrary, enabled: !!meQuery.data });
  const preferencesQuery = useQuery({ queryKey: ["preferences"], queryFn: getPreferences, enabled: !!meQuery.data });
  const { navigate, screen } = useScreenNavigation();
  const allLibraryEntries = libraryQuery.data ?? [];
  const parentLibraryEntries = allLibraryEntries.filter((item) => item.season_number === null);
  const library = getLatestEntriesByMedia(parentLibraryEntries);
  const catalogExisting = screen.kind === "catalog"
    ? library.find(
      (item) => item.provider === screen.result.provider_key
        && item.provider_id === screen.result.provider_id
        && item.media_type === screen.result.media_type
    )
    : undefined;
  const detailEntry = screen.kind === "detail"
    ? screen.entryId
      ? allLibraryEntries.find((item) => item.id === screen.entryId)
      : library.find((item) => item.media_type === screen.mediaType && item.slug === screen.slug)
    : undefined;

  useEffect(() => {
    if (meQuery.data && (window.location.pathname === "/login" || window.location.pathname === "/register")) {
      navigate({ kind: "home" }, true);
    }
  }, [meQuery.data, navigate]);

  useEffect(() => {
    if (meQuery.data && screen.kind === "settings" && ["providers", "users"].includes(screen.tab) && !meQuery.data.is_staff) {
      navigate({ kind: "settings", tab: "account" }, true);
    }
  }, [meQuery.data, navigate, screen]);

  useEffect(() => {
    if (screen.kind !== "detail" || !detailEntry || !libraryQuery.data) return;
    if (screen.slug && !window.location.pathname.startsWith("/library/")) return;
    navigate(detailScreenForItem(detailEntry), true);
  }, [detailEntry, libraryQuery.data, navigate, screen]);

  useEffect(() => {
    if (screen.kind === "category" && window.location.pathname.startsWith("/library/")) {
      navigate(screen, true);
    }
  }, [navigate, screen]);

  useEffect(() => {
    if (screen.kind === "catalog" && catalogExisting) {
      navigate(detailScreenForItem(catalogExisting), true);
    } else if (screen.kind === "catalog" && window.location.pathname.startsWith("/catalog/")) {
      navigate(screen, true);
    }
  }, [catalogExisting, navigate, screen]);

  if (meQuery.isLoading) {
    return <BootScreen />;
  }

  if (meQuery.error && (!(meQuery.error instanceof ApiError) || meQuery.error.status !== 401)) {
    return <ServiceErrorScreen message={meQuery.error.message} onRetry={() => meQuery.refetch()} />;
  }

  if (!meQuery.data) {
    return <AuthScreen />;
  }

  const preferences = preferencesQuery.data ?? defaultPreferences;
  const counts = getMediaCounts(library);
  const openDetail = (entryId: number, entry?: LibraryItem) => {
    const target = entry ?? allLibraryEntries.find((item) => item.id === entryId);
    navigate(target ? detailScreenForItem(target) : { kind: "detail", entryId });
  };
  const openCatalog = (result: SearchResult) => {
    const existing = library.find(
      (item) => item.provider === result.provider_key
        && item.provider_id === result.provider_id
        && item.media_type === result.media_type
    );
    if (existing) {
      openDetail(existing.id, existing);
      return;
    }
    navigate({ kind: "catalog", result });
  };
  const detailMediaType = screen.kind === "detail"
    ? detailEntry?.media_type ?? screen.mediaType
    : screen.kind === "catalog"
      ? screen.result.media_type
      : "";
  const activeSearchMediaType =
    screen.kind === "category"
      ? screen.mediaType
      : screen.kind === "tv-series"
        ? "tv"
      : screen.kind === "search"
        ? screen.mediaType
        : mediaTypes.some((type) => type.value === detailMediaType)
          ? (detailMediaType as MediaType)
          : "";

  return (
    <div className="appShell">
      <aside className="sidebar" aria-label="Plot 탐색">
        <button className="brandButton" onClick={() => navigate({ kind: "home" })} type="button">
          Plot
        </button>

        <nav className="sidebarNav" aria-label="라이브러리">
          <button className={screen.kind === "home" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "home" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faHouse} />홈</span>
          </button>
          <div className="categoryNav">
            {mediaTypes.map((type) => (
              <div className={type.value === "tv" ? "categoryNavGroup" : undefined} key={type.value}>
                <button
                  className={screen.kind === "category" && screen.mediaType === type.value ? "navItem active" : "navItem"}
                  onClick={() => navigate({ kind: "category", mediaType: type.value })}
                  type="button"
                >
                  <span className="navLabel"><FontAwesomeIcon icon={type.icon} /><span>{type.label}</span></span>
                  <span className="navCount">{counts[type.value] ?? 0}</span>
                </button>
                {type.value === "tv" && (
                  <button
                    className={screen.kind === "tv-series" ? "navItem navSubItem active" : "navItem navSubItem"}
                    onClick={() => navigate({ kind: "tv-series" })}
                    type="button"
                  >
                    <span className="navLabel"><span className="navBranch" aria-hidden="true" /><span>TV 시리즈</span></span>
                    <span className="navCount">{counts.tv ?? 0}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </nav>
        <nav className="sidebarUtilityNav" aria-label="계정 및 설정">
          <button className={screen.kind === "stats" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "stats" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faChartSimple} /><span className="utilityNavText">통계</span></span>
          </button>
          <button className={screen.kind === "settings" ? "navItem active" : "navItem"} onClick={() => navigate({ kind: "settings", tab: "account" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faGear} /><span className="utilityNavText">설정</span></span>
          </button>
          <SidebarProfile
            avatar={preferences.avatar_data_url}
            username={meQuery.data.username}
          />
        </nav>
      </aside>

      <main className="workspace">
        <TopSearchBar
          activeMediaType={activeSearchMediaType}
          initialQuery={screen.kind === "search" ? screen.query : ""}
          onSearch={(query, mediaType) => navigate({ kind: "search", query, mediaType })}
        />
        <div className="screenFrame">
          {screen.kind === "home" && <HomeScreen library={library} loading={libraryQuery.isLoading} preferences={preferences} seasonLibrary={allLibraryEntries.filter((item) => item.season_number !== null)} onOpenDetail={openDetail} />}
          {screen.kind === "category" && (
            <CategoryScreen library={parentLibraryEntries} loading={libraryQuery.isLoading} mediaType={screen.mediaType} preferences={preferences} onOpenDetail={openDetail} />
          )}
          {screen.kind === "tv-series" && (
            <TVSeriesScreen
              library={allLibraryEntries}
              loading={libraryQuery.isLoading}
              preferences={preferences}
              onOpenSeason={(item, season) => navigate({ ...detailScreenForItem(item), season })}
            />
          )}
          {screen.kind === "search" && (
            <SearchScreen
              library={library}
              mediaType={screen.mediaType}
              preferences={preferences}
              query={screen.query}
              onOpenCatalog={openCatalog}
              onOpenDetail={openDetail}
            />
          )}
          {screen.kind === "catalog" && !catalogExisting && (
            <CatalogDetailScreen
              library={library}
              preferences={preferences}
              result={screen.result}
              onOpenDetail={openDetail}
            />
          )}
          {screen.kind === "detail" && detailEntry && (
            <DetailScreen
              entryId={detailEntry.id}
              initialSeason={screen.season}
              preferences={preferences}
              onOpenCatalog={openCatalog}
              onSeasonChanged={(season) => navigate({ ...detailScreenForItem(detailEntry), season })}
              onEntryChanged={(nextEntry) => nextEntry === null
                ? navigate({ kind: "home" }, true)
                : navigate(detailScreenForItem(nextEntry), true)}
            />
          )}
          {screen.kind === "detail" && !detailEntry && libraryQuery.isLoading && <Notice state="loading">상세 정보를 불러오는 중입니다.</Notice>}
          {screen.kind === "detail" && !detailEntry && !libraryQuery.isLoading && <Notice state="error">해당 작품을 라이브러리에서 찾지 못했습니다.</Notice>}
          {screen.kind === "catalog" && catalogExisting && (
            <DetailScreen
              entryId={catalogExisting.id}
              preferences={preferences}
              onOpenCatalog={openCatalog}
              onSeasonChanged={(season) => navigate({ ...detailScreenForItem(catalogExisting), season })}
              onEntryChanged={(nextEntry) => nextEntry === null
                ? navigate({ kind: "home" }, true)
                : navigate(detailScreenForItem(nextEntry), true)}
            />
          )}
          {screen.kind === "stats" && <StatsScreen library={library} preferences={preferences} trackingEntries={parentLibraryEntries} />}
          {screen.kind === "settings" && (
            <SettingsScreen
              activeTab={screen.tab}
              preferences={preferences}
              user={meQuery.data}
              onTabChange={(tab) => navigate({ kind: "settings", tab })}
            />
          )}
        </div>
      </main>
    </div>
  );
}

function SidebarProfile({ avatar, username }: { avatar: string; username: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(["me"], null);
      navigateToAuth("login", true);
    }
  });

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <div className="sidebarProfile" ref={rootRef}>
      <button aria-expanded={open} className="profileTrigger" onClick={() => setOpen((value) => !value)} type="button">
        <UserAvatar avatar={avatar} username={username} />
        <span className="profileTriggerName">{username}</span>
        <FontAwesomeIcon className={open ? "profileChevron open" : "profileChevron"} icon={faChevronRight} />
      </button>
      {open && (
        <div className="profileFlyout">
          <button className="profileLogout" disabled={logoutMutation.isPending} onClick={() => logoutMutation.mutate()} type="button"><FontAwesomeIcon icon={faArrowRightFromBracket} />로그아웃</button>
          {logoutMutation.error && <span className="profileMenuError">{logoutMutation.error.message}</span>}
        </div>
      )}
    </div>
  );
}

function UserAvatar({ avatar, username }: { avatar: string; username: string }) {
  return (
    <span className="userAvatar">
      {avatar ? <img alt="" src={avatar} /> : username ? <span>{username.slice(0, 1).toUpperCase()}</span> : <FontAwesomeIcon icon={faUser} />}
    </span>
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
    <div className="searchOverlay">
      <form className="searchBar" role="search" onSubmit={submit}>
        <FontAwesomeIcon icon={faMagnifyingGlass} />
        <input
          aria-label="작품 검색"
          placeholder={`${scopeLabel} 검색`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label="미디어 종류"
          className="searchScope"
          value={mediaType}
          onChange={(event) => setMediaType(event.target.value as MediaType | "")}
        >
          <option value="">전체</option>
          {mediaTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
        </select>
      </form>
    </div>
  );
}

function BootScreen() {
  return (
    <main className="bootScreen">
      <FontAwesomeIcon icon={faCircleNotch} spin />
    </main>
  );
}

function ServiceErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="bootScreen">
      <section className="authPanel serviceErrorPanel">
        <h1>Plot</h1>
        <Notice state="error">{message}</Notice>
        <ActionButton className="primaryButton" onClick={onRetry} size="large" type="button">다시 시도</ActionButton>
      </section>
    </main>
  );
}

const authPosterSources = Array.from(
  { length: 33 },
  (_, index) => `/assets/auth-posters/poster-${String(index + 1).padStart(2, "0")}.webp`
);

const shuffledAuthPosterSources = [...authPosterSources];

for (let index = shuffledAuthPosterSources.length - 1; index > 0; index -= 1) {
  const swapIndex = Math.floor(Math.random() * (index + 1));
  [shuffledAuthPosterSources[index], shuffledAuthPosterSources[swapIndex]] = [
    shuffledAuthPosterSources[swapIndex],
    shuffledAuthPosterSources[index]
  ];
}

const authPosterColumns = Array.from({ length: 10 }, (_, columnIndex) =>
  Array.from(
    { length: 6 },
    (_, rowIndex) => shuffledAuthPosterSources[(columnIndex + rowIndex * 10) % shuffledAuthPosterSources.length]
  )
);

function AuthPosterWall() {
  return (
    <div aria-hidden="true" className="authPosterWall">
      {authPosterColumns.map((posters, columnIndex) => (
        <div className="authPosterColumn" key={columnIndex}>
          <div className="authPosterSet">
            {posters.map((src, posterIndex) => (
              <span className="authPosterTile" key={posterIndex}>
                <img alt="" decoding="async" src={src} />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function AuthScreen() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">(() => authModeFromLocation());
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [securityCode, setSecurityCode] = useState("");

  const finishLogin = (user: User) => {
    navigateToAuth("login", true);
    window.history.replaceState({ screen: { kind: "home" } }, "", "/");
    queryClient.setQueryData(["me"], user);
  };

  const authMutation = useMutation({
    mutationFn: () => (mode === "login" ? loginUser(email, password) : register(username, email, password)),
    onSuccess: (result) => {
      if ("requires_two_factor" in result) {
        setTwoFactorRequired(true);
        setSecurityCode("");
        return;
      }
      finishLogin(result);
    }
  });
  const twoFactorMutation = useMutation({
    mutationFn: () => completeTwoFactorLogin(securityCode),
    onSuccess: finishLogin
  });
  const passkeyMutation = useMutation({ mutationFn: loginWithPasskey, onSuccess: finishLogin });

  useEffect(() => {
    const syncMode = () => setMode(authModeFromLocation());
    window.addEventListener("popstate", syncMode);
    return () => window.removeEventListener("popstate", syncMode);
  }, []);

  const changeMode = (next: "login" | "register") => {
    setMode(next);
    navigateToAuth(next);
    authMutation.reset();
    passkeyMutation.reset();
    setTwoFactorRequired(false);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (twoFactorRequired) twoFactorMutation.mutate();
    else authMutation.mutate();
  };

  return (
    <main className="authScreen">
      <AuthPosterWall />
      <section className="authPanel">
        <div className="authTitle">
          <h1>{twoFactorRequired ? "인증 코드" : mode === "login" ? "로그인" : "계정 만들기"}</h1>
          {twoFactorRequired && <p>인증 앱의 6자리 코드 또는 복구 코드를 입력해 주세요.</p>}
        </div>

        <form className="formStack" onSubmit={submit}>
          {twoFactorRequired ? (
            <FormField label="인증 코드">{(controlId) =>
              <input autoComplete="one-time-code" autoFocus className="formControl" id={controlId} name="one-time-code" required value={securityCode} onChange={(event) => setSecurityCode(event.target.value)} />
            }
            </FormField>
          ) : <>
          {mode === "register" && (
            <FormField label="사용자 이름">{(controlId) =>
              <input autoComplete="username" className="formControl" id={controlId} name="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            }
            </FormField>
          )}
          <FormField label="이메일">{(controlId) =>
            <input autoComplete={mode === "login" ? "username webauthn" : "email"} className="formControl" id={controlId} inputMode="email" name={mode === "login" ? "username" : "email"} required type={mode === "register" ? "email" : "text"} value={email} onChange={(event) => setEmail(event.target.value)} />
          }
          </FormField>
          <FormField label="비밀번호">{(controlId) =>
            <input
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              className="formControl"
              id={controlId}
              name="password"
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          }
          </FormField>
          </>}

          {(twoFactorMutation.error || authMutation.error) && <Notice state="error">{(twoFactorMutation.error ?? authMutation.error)!.message}</Notice>}

          <ActionButton className="primaryButton" disabled={authMutation.isPending || twoFactorMutation.isPending} size="large" type="submit">
            {twoFactorRequired ? "확인" : mode === "login" ? "로그인" : "계정 만들기"}
          </ActionButton>
        </form>

        {!twoFactorRequired && mode === "login" && <>
          <div className="authDivider"><span>또는</span></div>
          <ActionButton className="passkeyLoginButton" disabled={passkeyMutation.isPending} onClick={() => passkeyMutation.mutate()} size="large" type="button"><FontAwesomeIcon icon={faKey} />패스키로 로그인</ActionButton>
          {passkeyMutation.error && <Notice state="error">{passkeyMutation.error.message}</Notice>}
        </>}

        {twoFactorRequired ? <p className="authModePrompt"><button onClick={() => { setTwoFactorRequired(false); twoFactorMutation.reset(); }} type="button">비밀번호 로그인으로 돌아가기</button></p> : <p className="authModePrompt">
          {mode === "login" ? "처음이신가요?" : "이미 계정이 있나요?"}
          <button onClick={() => changeMode(mode === "login" ? "register" : "login")} type="button">
            {mode === "login" ? "계정 만들기" : "로그인"}
          </button>
        </p>}
      </section>
    </main>
  );
}

function HomeScreen({
  library,
  loading,
  onOpenDetail,
  preferences,
  seasonLibrary
}: {
  library: LibraryItem[];
  loading: boolean;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  seasonLibrary: LibraryItem[];
}) {
  const queryClient = useQueryClient();
  const [customizing, setCustomizing] = useState(false);
  const sections = preferences.home_sections ?? defaultPreferences.home_sections;
  const sectionOrderRef = useRef(new Map<HomeSectionKey, number[]>());
  const seasonTrackingsByMedia = useMemo(() => {
    const latestBySeason = new Map<string, LibraryItem>();
    seasonLibrary.forEach((entry) => {
      const key = `${entry.media_id}:${entry.season_number}`;
      const current = latestBySeason.get(key);
      if (!current || entry.playthrough > current.playthrough || (entry.playthrough === current.playthrough && dateTime(entry.updated_at) > dateTime(current.updated_at))) {
        latestBySeason.set(key, entry);
      }
    });
    const grouped = new Map<number, LibraryItem[]>();
    latestBySeason.forEach((entry) => grouped.set(entry.media_id, [...(grouped.get(entry.media_id) ?? []), entry]));
    grouped.forEach((entries) => entries.sort((a, b) => (a.season_number ?? 0) - (b.season_number ?? 0)));
    return grouped;
  }, [seasonLibrary]);
  const sectionItems = useMemo(() => {
    const result = new Map<HomeSectionKey, LibraryItem[]>();

    sections.forEach((section) => {
      const sortedItems = getHomeSectionItems(library, section);
      const itemById = new Map(sortedItems.map((item) => [item.id, item]));
      const stableIds = (sectionOrderRef.current.get(section.key) ?? []).filter((id) => itemById.has(id));
      const seenIds = new Set(stableIds);

      sortedItems.forEach((item) => {
        if (!seenIds.has(item.id)) {
          stableIds.push(item.id);
          seenIds.add(item.id);
        }
      });

      sectionOrderRef.current.set(section.key, stableIds);
      result.set(section.key, stableIds.map((id) => itemById.get(id)).filter((item): item is LibraryItem => Boolean(item)));
    });

    return result;
  }, [library, sections]);
  const preferencesMutation = useMutation({
    mutationFn: (homeSections: HomeSectionPreference[]) => updatePreferences({ home_sections: homeSections }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["preferences"], updated);
      setCustomizing(false);
    }
  });

  return (
    <section className="pageScreen homeScreen">
      <PageHeading
        actions={<IconButton className="pageHeadingAction" label="홈 구성 편집" onClick={() => setCustomizing(true)} title="홈 구성 편집"><FontAwesomeIcon icon={faSliders} /></IconButton>}
        title="홈"
      />
      {loading && <Notice state="loading">라이브러리를 불러오는 중입니다</Notice>}
      {!loading && !library.length && <Notice>아무런 항목도 없어요</Notice>}
      {!loading && !!library.length && sections.map((section) => (
        <PosterShelf
          emptyLabel="항목이 없습니다"
          items={(sectionItems.get(section.key) ?? []).slice(0, section.limit)}
          key={section.key}
          loading={false}
          preferences={preferences}
          quickProgress
          seasonTrackingsByMedia={seasonTrackingsByMedia}
          title={getHomeSectionLabel(section.key)}
          onOpenDetail={onOpenDetail}
        />
      ))}
      {customizing && (
        <HomeLayoutDialog
          error={preferencesMutation.error?.message}
          initialSections={sections}
          pending={preferencesMutation.isPending}
          onClose={() => setCustomizing(false)}
          onSave={(next) => preferencesMutation.mutate(next)}
        />
      )}
    </section>
  );
}

function HomeLayoutDialog({
  error,
  initialSections,
  onClose,
  onSave,
  pending
}: {
  error?: string;
  initialSections: HomeSectionPreference[];
  onClose: () => void;
  onSave: (sections: HomeSectionPreference[]) => void;
  pending: boolean;
}) {
  const [sections, setSections] = useState(() => initialSections.map((section) => ({ ...section })));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const available = homeSectionOptions.filter((option) => !sections.some((section) => section.key === option.key));
  const [nextKey, setNextKey] = useState<HomeSectionKey | "">(available[0]?.key ?? "");

  useEffect(() => {
    if (nextKey && available.some((option) => option.key === nextKey)) return;
    setNextKey(available[0]?.key ?? "");
  }, [available, nextKey]);

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setSections((current) => {
      const source = current.findIndex((item) => item.key === active.id);
      const target = current.findIndex((item) => item.key === over.id);
      return source < 0 || target < 0 ? current : arrayMove(current, source, target);
    });
  };

  return (
    <DialogFrame className="homeLayoutDialog" onClose={onClose} title="홈 구성">
      <DndContext collisionDetection={closestCenter} sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={sections.map((section) => section.key)} strategy={verticalListSortingStrategy}>
          <div className="homeLayoutRows">
            {sections.map((section) => (
              <SortableHomeSection
                key={section.key}
                section={section}
                onLimitChange={(limit) => setSections((current) => current.map((item) => item.key === section.key ? { ...item, limit } : item))}
                onRemove={() => setSections((current) => current.filter((item) => item.key !== section.key))}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <div className="homeLayoutAdd">
        <label><span>새 섹션</span><select aria-label="추가할 홈 섹션" disabled={!available.length} onChange={(event) => setNextKey(event.target.value as HomeSectionKey)} value={nextKey}>
          {available.length ? available.map((option) => <option key={option.key} value={option.key}>{option.label}</option>) : <option>추가할 섹션 없음</option>}
        </select></label>
        <ActionButton disabled={!nextKey} onClick={() => nextKey && setSections((current) => [...current, { key: nextKey, limit: 12 }])} type="button"><FontAwesomeIcon icon={faPlus} />추가</ActionButton>
      </div>
      {error && <Notice state="error">{error}</Notice>}
      <ActionButton className="saveButton homeLayoutSave" disabled={pending} onClick={() => onSave(sections)} size="large" type="button">저장</ActionButton>
    </DialogFrame>
  );
}

function SortableHomeSection({
  onLimitChange,
  onRemove,
  section
}: {
  onLimitChange: (limit: number) => void;
  onRemove: () => void;
  section: HomeSectionPreference;
}) {
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } = useSortable({ id: section.key });
  return (
    <article
      className={`homeLayoutRow${isDragging ? " dragging" : ""}`}
      ref={setNodeRef}
      style={{ transform: DndCss.Transform.toString(transform), transition }}
    >
      <IconButton
        {...attributes}
        {...listeners}
        className="homeLayoutHandle"
        label={`${getHomeSectionLabel(section.key)} 순서 이동`}
        title="순서 변경"
      >
        <FontAwesomeIcon icon={faGripVertical} />
      </IconButton>
      <strong>{getHomeSectionLabel(section.key)}</strong>
      <label className="homeLayoutLimit">
        <input
          aria-label={`${getHomeSectionLabel(section.key)} 표시 개수`}
          max={30}
          min={1}
          onChange={(event) => onLimitChange(clampNumber(Number(event.target.value), 1, 30))}
          type="number"
          value={section.limit}
        />
        <span aria-hidden="true">개</span>
      </label>
      <div className="homeLayoutRowActions">
        <IconButton label="홈에서 제거" onClick={onRemove} title="홈에서 제거"><FontAwesomeIcon icon={faXmark} /></IconButton>
      </div>
    </article>
  );
}

function LibraryViewControls({
  duplicateDisplay,
  grouping,
  onDuplicateDisplayChange,
  onGroupingChange,
  onSortChange,
  sortBy
}: {
  duplicateDisplay: UserPreferences["duplicate_display"];
  grouping: UserPreferences["library_grouping"];
  onDuplicateDisplayChange: (value: UserPreferences["duplicate_display"]) => void;
  onGroupingChange: (value: UserPreferences["library_grouping"]) => void;
  onSortChange: (value: LibrarySort) => void;
  sortBy: LibrarySort;
}) {
  return (
    <div className="categoryControls">
      <label><span className="srOnly">목록 구성</span><select aria-label="목록 구성" value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">상태별 보기</option><option value="none">한 번에 보기</option></select></label>
      <label><span className="srOnly">회차 표시</span><select aria-label="회차 표시" value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">최근 기록만</option><option value="all">모든 회차</option></select></label>
      <label><span className="srOnly">정렬</span><select aria-label="정렬" value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">최근 수정순</option><option value="title">제목순</option><option value="release">출시일순</option><option value="progress">진행률순</option></select></label>
    </div>
  );
}

function CategoryScreen({
  library,
  loading,
  mediaType,
  onOpenDetail,
  preferences
}: {
  library: LibraryItem[];
  loading: boolean;
  mediaType: MediaType;
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const [sortBy, setSortBy] = useState<LibrarySort>("recent");
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const allOfType = library.filter((item) => item.media_type === mediaType);
  const uniqueOfType = getLatestEntriesByMedia(allOfType);
  const visible = (duplicateDisplay === "all" ? allOfType : uniqueOfType)
    .sort((a, b) => {
      if (sortBy === "title") return a.title.localeCompare(b.title, preferences.locale);
      if (sortBy === "release") return (b.release_year ?? 0) - (a.release_year ?? 0) || a.title.localeCompare(b.title);
      if (sortBy === "progress") return getProgressPercent(b) - getProgressPercent(a) || dateTime(b.updated_at) - dateTime(a.updated_at);
      return dateTime(b.updated_at) - dateTime(a.updated_at);
    });
  const trackingNumbers = getTrackingNumbers(allOfType);
  const preferenceMutation = useMutation({
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  const grouped = statusOrder
    .map((status) => ({ status, items: visible.filter((item) => item.status === status) }))
    .filter((group) => group.items.length > 0);

  return (
    <section className="pageScreen">
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={duplicateDisplay} grouping={grouping} sortBy={sortBy} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={setSortBy} />}
        subtitle={duplicateDisplay === "all" && allOfType.length !== uniqueOfType.length ? `${uniqueOfType.length}개 작품 · ${allOfType.length}개 기록` : `${uniqueOfType.length}개 항목`}
        title={getMediaTypeLabel(mediaType)}
      />
      {loading && <Notice state="loading">라이브러리를 불러오는 중입니다.</Notice>}
      {!loading && !allOfType.length && <Notice>아직 항목이 없습니다</Notice>}
      {!loading && !!visible.length && grouping === "status" && grouped.map((group) => (
        <PosterShelf
          emptyLabel=""
          items={group.items}
          key={group.status}
          layout="grid"
          loading={false}
          preferences={preferences}
          showDateMetadata
          title={getStatusLabel(group.status)}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          onOpenDetail={onOpenDetail}
        />
      ))}
      {!loading && !!visible.length && grouping === "none" && (
        <PosterGrid
          items={visible}
          preferences={preferences}
          trackingNumbers={duplicateDisplay === "all" ? trackingNumbers : undefined}
          onOpenDetail={onOpenDetail}
        />
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </section>
  );
}

function TVSeriesScreen({
  library,
  loading,
  onOpenSeason,
  preferences
}: {
  library: LibraryItem[];
  loading: boolean;
  onOpenSeason: (item: LibraryItem, season: string) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const [sortBy, setSortBy] = useState<LibrarySort>("recent");
  const grouping = preferences.library_grouping ?? "status";
  const duplicateDisplay = preferences.duplicate_display ?? "latest";
  const series = useMemo(
    () => getLatestEntriesByMedia(library.filter((item) => item.media_type === "tv" && item.season_number === null))
      .sort((a, b) => a.title.localeCompare(b.title, preferences.locale)),
    [library, preferences.locale]
  );
  const structureQueries = useQueries({
    queries: series.map((item) => ({
      queryKey: ["media-structure", item.media_id, "base"],
      queryFn: () => getLibraryStructure(item.id),
      staleTime: mediaClientCacheTtl(item),
      gcTime: STABLE_MEDIA_CACHE_TTL_MS
    }))
  });
  const seasonGroupsBySeries = structureQueries.map((query) =>
    (query.data?.groups ?? []).filter((group) => (group.number ?? 0) > 0)
  );
  const visibleSeriesCount = seasonGroupsBySeries.filter((groups) => groups.length > 0).length;
  const seasonCount = seasonGroupsBySeries.reduce((count, groups) => count + groups.length, 0);
  const loadingStructures = structureQueries.some((query) => query.isPending);
  const structureError = structureQueries.find((query) => query.error)?.error;
  const preferenceMutation = useMutation({
    mutationFn: (patch: UserPreferencesPatch) => updatePreferences(patch),
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  type SeasonCardItem = {
    group: MediaStructure["groups"][number];
    item: LibraryItem;
    tracking?: LibraryItem;
  };
  const seasonCards = series.flatMap<SeasonCardItem>((item, index) => {
    const groups = seasonGroupsBySeries[index];
    if (structureQueries[index].isPending || structureQueries[index].error || groups.length === 0) return [];
    return groups.flatMap<SeasonCardItem>((group) => {
      const trackings = library
        .filter((entry) => entry.media_id === item.media_id && entry.season_number === group.number)
        .sort((a, b) => b.playthrough - a.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at));
      const visibleTrackings = duplicateDisplay === "all" ? trackings : trackings.slice(0, 1);
      return visibleTrackings.length
        ? visibleTrackings.map<SeasonCardItem>((tracking) => ({ group, item, tracking }))
        : [{ group, item, tracking: undefined }];
    });
  }).sort((a, b) => {
    if (sortBy === "title") {
      return a.item.title.localeCompare(b.item.title, preferences.locale) || (a.group.number ?? 0) - (b.group.number ?? 0);
    }
    if (sortBy === "release") {
      return dateTime(b.group.release_date) - dateTime(a.group.release_date) || a.item.title.localeCompare(b.item.title, preferences.locale);
    }
    if (sortBy === "progress") {
      return getProgressPercent(b.tracking ?? b.item) - getProgressPercent(a.tracking ?? a.item) || dateTime(b.tracking?.updated_at ?? b.group.release_date) - dateTime(a.tracking?.updated_at ?? a.group.release_date);
    }
    return dateTime(b.tracking?.updated_at ?? b.group.release_date) - dateTime(a.tracking?.updated_at ?? a.group.release_date);
  });
  const groupedCards = [
    ...statusOrder.map((status) => ({ key: status, label: getStatusLabel(status), cards: seasonCards.filter((card) => card.tracking?.status === status) })),
    { key: "untracked", label: "기록 없음", cards: seasonCards.filter((card) => !card.tracking) }
  ].filter((group) => group.cards.length > 0);

  return (
    <section className="pageScreen tvSeriesScreen">
      <PageHeading
        actions={<LibraryViewControls duplicateDisplay={duplicateDisplay} grouping={grouping} sortBy={sortBy} onDuplicateDisplayChange={(value) => preferenceMutation.mutate({ duplicate_display: value })} onGroupingChange={(value) => preferenceMutation.mutate({ library_grouping: value })} onSortChange={setSortBy} />}
        subtitle={loadingStructures ? "시리즈 정보를 확인하는 중" : `${visibleSeriesCount}개 작품 · ${seasonCount}개 시즌`}
        title="TV 시리즈"
      />
      {loading && <Notice state="loading">라이브러리를 불러오는 중입니다.</Notice>}
      {!loading && loadingStructures && <Notice state="loading">TV 시즌 정보를 불러오는 중입니다.</Notice>}
      {structureError && <Notice state="error">{structureError.message}</Notice>}
      {!loading && !loadingStructures && !structureError && !visibleSeriesCount && <Notice>표시할 TV 시리즈가 없습니다</Notice>}
      {!loading && !loadingStructures && !!seasonCards.length && grouping === "status" && groupedCards.map((section) => (
        <section className="posterShelf" key={section.key}>
          <h2>{section.label}</h2>
          <div className="posterGrid">
            {section.cards.map(({ group, item, tracking }) => (
              <TVSeasonCard
                group={group}
                item={item}
                key={`${item.media_id}-${group.id}-${tracking?.id ?? "untracked"}`}
                preferences={preferences}
                showStatusIcon={false}
                tracking={tracking}
                trackingNumber={duplicateDisplay === "all" ? tracking?.playthrough : undefined}
                onOpen={() => onOpenSeason(item, group.id)}
              />
            ))}
          </div>
        </section>
      ))}
      {!loading && !loadingStructures && !!seasonCards.length && grouping === "none" && (
        <div className="posterGrid">
          {seasonCards.map(({ group, item, tracking }) => (
            <TVSeasonCard
              group={group}
              item={item}
              key={`${item.media_id}-${group.id}-${tracking?.id ?? "untracked"}`}
              preferences={preferences}
              showStatusIcon
              tracking={tracking}
              trackingNumber={duplicateDisplay === "all" ? tracking?.playthrough : undefined}
              onOpen={() => onOpenSeason(item, group.id)}
            />
          ))}
        </div>
      )}
      {preferenceMutation.error && <Notice state="error">{preferenceMutation.error.message}</Notice>}
    </section>
  );
}

function TVSeasonCard({
  group,
  item,
  onOpen,
  preferences,
  showStatusIcon,
  tracking,
  trackingNumber
}: {
  group: MediaStructure["groups"][number];
  item: LibraryItem;
  onOpen: () => void;
  preferences: UserPreferences;
  showStatusIcon: boolean;
  tracking?: LibraryItem;
  trackingNumber?: number;
}) {
  const progress = tracking ? getProgressPercent(tracking) : 0;
  const title = `${item.title} · ${group.title}`;
  const summary = tracking ? getPosterSummaryText(tracking, trackingNumber) : "기록 없음";
  const posterDate = tracking ? getPosterDate(tracking, preferences) : group.release_date ? formatLooseDate(group.release_date, preferences) : "";
  return (
    <article className="posterCardSlot">
      <button aria-label={`${title}: ${summary}`} className="posterCard" onClick={onOpen} type="button">
        <span className="posterArtwork">
          {group.poster_url || item.poster_url
            ? <img alt="" loading="lazy" src={group.poster_url || item.poster_url} />
            : <span className="posterPlaceholder">TV</span>}
          {(showStatusIcon && tracking || posterDate) && <span className="posterStatusMetadata">{showStatusIcon && tracking && <span className={`posterStatusIcon status-${tracking.status}`} title={getStatusLabel(tracking.status)}><FontAwesomeIcon icon={getStatusIcon(tracking.status)} /></span>}{posterDate && <time>{posterDate}</time>}</span>}
          {tracking && tracking.status !== "completed" && progress > 0 && <span className="posterProgress" aria-hidden="true"><span style={{ transform: `scaleX(${progress / 100})` }} /></span>}
        </span>
        <PosterCardTitle badge={`시즌 ${group.number}`} title={item.title} />
      </button>
      <div className="posterMetaRow"><span className="posterSummary">{tracking ? <PosterTrackingSummary item={tracking} trackingNumber={trackingNumber} /> : summary}</span></div>
    </article>
  );
}

function SearchScreen({
  query,
  mediaType,
  library,
  onOpenCatalog,
  preferences,
  onOpenDetail
}: {
  query: string;
  mediaType: MediaType | "";
  library: LibraryItem[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryItem) => void;
  preferences: UserPreferences;
}) {
  const [addingResult, setAddingResult] = useState<SearchResult | null>(null);
  const searchQuery = useQuery({
    queryKey: ["search", query, mediaType],
    queryFn: () => searchMedia(query, mediaType),
    enabled: !!query,
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: CLIENT_CACHE_TTL_MS
  });

  const results = searchQuery.data?.results ?? [];
  const scopeLabel = mediaType ? getMediaTypeLabel(mediaType) : "전체";

  return (
    <section className="pageScreen searchResultsScreen">
      <PageHeading subtitle={`${scopeLabel} 검색 · ${results.length}개 결과`} title={query} />
      {searchQuery.isLoading && <Notice state="loading">검색 중입니다</Notice>}
      {searchQuery.error && <Notice state="error">{searchQuery.error.message}</Notice>}
      {!!searchQuery.data?.problems.length && (
        <Notice state="warning">{searchQuery.data.problems.map((problem) => `${problem.provider_name}: ${problem.message}`).join(" / ")}</Notice>
      )}
      {!searchQuery.isLoading && !searchQuery.error && !results.length && <Notice>검색 결과가 없습니다</Notice>}
      {!!results.length && (
        <div className="searchGrid">
          {results.map((result) => {
            const existing = library.find(
              (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
            );
            const openResult = () => existing ? onOpenDetail(existing.id, existing) : onOpenCatalog(result);
            return (
              <article className="searchCard" key={`${result.provider_key}:${result.provider_id}:${result.media_type}`}>
                <button
                  className="searchPoster"
                  aria-label={`${result.title} 상세 보기`}
                  onClick={openResult}
                  type="button"
                >
                  {result.poster_url ? <img alt="" loading="lazy" src={result.poster_url} /> : <span>{getMediaTypeLabel(result.media_type)}</span>}
                </button>
                <button className="searchResultTitle" onClick={openResult} title={result.title} type="button">{result.title}</button>
                <span title={[result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}>
                  {[result.subtitle, result.year, result.provider_name].filter(Boolean).join(" · ")}
                </span>
                <ActionButton
                  className="searchAction"
                  onClick={() => {
                    if (existing) {
                      onOpenDetail(existing.id, existing);
                      return;
                    }
                    setAddingResult(result);
                  }}
                  size="compact"
                  type="button"
                >
                  {!existing && <FontAwesomeIcon icon={faPlus} />}
                  {existing ? "열기" : "추가"}
                </ActionButton>
              </article>
            );
          })}
        </div>
      )}
      {addingResult && (
        <AddTrackingDialog
          preferences={preferences}
          result={addingResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAddingResult(null)}
        />
      )}
    </section>
  );
}

function CatalogDetailScreen({
  library,
  onOpenDetail,
  preferences,
  result
}: {
  library: LibraryItem[];
  onOpenDetail: (entryId: number, entry?: LibraryItem) => void;
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const [adding, setAdding] = useState(false);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const detailQuery = useQuery({
    queryKey: ["catalog", result.provider_key, result.provider_id, result.media_type],
    queryFn: () => getCatalogDetail(result),
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const existing = library.find(
    (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
  );
  const metadata = mergeMediaMetadata(result.metadata, detailQuery.data?.metadata);
  const enrichedResult: SearchResult = {
    ...result,
    raw: detailQuery.data?.raw ?? result.raw,
    metadata
  };
  const rows = getCatalogDetailRows(result, metadata);
  const hasTimeToBeat = result.media_type === "game" && hasGameTimeToBeat(metadata);

  return (
    <section className="detailScreen catalogDetailScreen">
      <MediaHero
        actions={(
          <ActionButton className="catalogPrimaryAction" onClick={() => existing ? onOpenDetail(existing.id, existing) : setAdding(true)} size="large" type="button">
            {existing ? "기록 열기" : <><FontAwesomeIcon icon={faPlus} />추가</>}
          </ActionButton>
        )}
        metadata={metadata}
        originalTitle={result.subtitle}
        posterUrl={result.poster_url}
        title={result.title}
        onReadMore={() => setSynopsisOpen(true)}
      />
      {(detailQuery.isLoading || detailQuery.error) && (
        <div className="detailStateNotice">
          {detailQuery.isLoading && <Notice state="loading">상세 정보를 불러오는 중입니다</Notice>}
          {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
        </div>
      )}
      <div className={`detailBody catalogDetailBody${hasTimeToBeat ? " hasTimeToBeat" : ""}`} data-testid="detail-layout">
        {hasTimeToBeat && <div className="detailPrimary catalogDetailPrimary"><GameTimeToBeatSection metadata={metadata} /></div>}
        <div className="detailAside">
          <section className="factsSection detailSection">
            <h2>작품 정보</h2>
            <dl className="factList">
              {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              <div>
                <dt>공급자</dt>
                <dd>{result.external_url ? <a href={result.external_url} rel="noreferrer" target="_blank">{result.provider_name}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a> : result.provider_name}</dd>
              </div>
            </dl>
          </section>
        </div>
        {!!metadata.characters.length && <CharacterSection characters={metadata.characters} />}
      </div>
      {synopsisOpen && <SynopsisDialog description={metadata.description} title={result.title} onClose={() => setSynopsisOpen(false)} />}
      {adding && (
        <AddTrackingDialog
          preferences={preferences}
          result={enrichedResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}

function MediaHero({
  actions,
  metadata,
  onReadMore,
  originalTitle,
  posterUrl,
  scoreSummary,
  title
}: {
  actions?: ReactNode;
  metadata: MediaMetadata;
  onReadMore: () => void;
  originalTitle: string;
  posterUrl: string;
  scoreSummary?: ReactNode;
  title: string;
}) {
  const [galleryOpen, setGalleryOpen] = useState(false);
  const hasBackdrop = Boolean(metadata.backdrop_url);
  const visibleGenres = metadata.genres.slice(0, 5);
  const hiddenGenreCount = metadata.genres.length - visibleGenres.length;
  return (
    <header className={`detailHero${hasBackdrop ? " hasBackdrop" : " noBackdrop"}`}>
      {hasBackdrop && <div className="heroMedia" aria-hidden="true"><img alt="" src={metadata.backdrop_url} /></div>}
      <div className="heroContent">
        {posterUrl ? (
          <button
            aria-label={`${title} 이미지 크게 보기`}
            className="heroPoster mediaGalleryTrigger"
            onClick={() => setGalleryOpen(true)}
            type="button"
          >
            <img alt={`${title} 포스터`} src={posterUrl} />
            <span className="mediaGalleryTriggerHint"><FontAwesomeIcon icon={faMagnifyingGlass} />크게 보기</span>
          </button>
        ) : <div className="heroPoster"><span>이미지 없음</span></div>}
        <div className="heroCopy">
          <div className="heroHeading">
            <h1>{title}</h1>
            {originalTitle && <p className="originalTitle">{originalTitle}</p>}
          </div>
          {!!metadata.genres.length && (
            <div className="genreList">
              {visibleGenres.map((genre) => <span key={genre}>{genre}</span>)}
              {hiddenGenreCount > 0 && <span className="genreOverflow" title={metadata.genres.slice(5).join(", ")}>+{hiddenGenreCount}</span>}
            </div>
          )}
          {metadata.description && (
            <>
              <p className="synopsisPreview">{metadata.description}</p>
              {metadata.description.length > 120 && <button className="readMoreButton" onClick={onReadMore} type="button">더보기</button>}
            </>
          )}
          {(scoreSummary || actions) && (
            <div className="heroFooter">
              {scoreSummary}
              {actions && <div className="heroActions">{actions}</div>}
            </div>
          )}
        </div>
      </div>
      {galleryOpen && (
        <MediaGalleryDialog
          backdropUrl={metadata.backdrop_url}
          posterUrl={posterUrl}
          title={title}
          onClose={() => setGalleryOpen(false)}
        />
      )}
    </header>
  );
}

function MediaGalleryDialog({
  backdropUrl,
  onClose,
  posterUrl,
  title
}: {
  backdropUrl: string;
  onClose: () => void;
  posterUrl: string;
  title: string;
}) {
  const slides = useMemo(() => [
    posterUrl ? { alt: `${title} 포스터`, label: "포스터", url: posterUrl } : null,
    backdropUrl ? { alt: `${title} 배너 이미지`, label: "배너 이미지", url: backdropUrl } : null
  ].filter((slide): slide is { alt: string; label: string; url: string } => Boolean(slide)), [backdropUrl, posterUrl, title]);
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartXRef = useRef<number | null>(null);
  const hasMultipleSlides = slides.length > 1;

  const move = (direction: -1 | 1) => {
    if (!hasMultipleSlides) return;
    setActiveIndex((current) => (current + direction + slides.length) % slides.length);
  };

  useEffect(() => {
    const navigateWithKeyboard = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") move(-1);
      if (event.key === "ArrowRight") move(1);
    };
    window.addEventListener("keydown", navigateWithKeyboard);
    return () => window.removeEventListener("keydown", navigateWithKeyboard);
  }, [hasMultipleSlides, slides.length]);

  const activeSlide = slides[activeIndex];
  if (!activeSlide) return null;

  return (
    <DialogFrame backdropClassName="mediaGalleryBackdrop" className="mediaGalleryDialog" title={`${title} 이미지`} onClose={onClose}>
      <div
        className="mediaGalleryViewport"
        onTouchEnd={(event) => {
          if (touchStartXRef.current === null) return;
          const distance = event.changedTouches[0].clientX - touchStartXRef.current;
          touchStartXRef.current = null;
          if (Math.abs(distance) < 44) return;
          move(distance > 0 ? -1 : 1);
        }}
        onTouchStart={(event) => { touchStartXRef.current = event.touches[0].clientX; }}
      >
        <img alt={activeSlide.alt} src={activeSlide.url} />
        {hasMultipleSlides && (
          <>
            <IconButton className="mediaGalleryArrow isPrevious" label="이전 이미지" onClick={() => move(-1)}>
              <FontAwesomeIcon icon={faChevronLeft} />
            </IconButton>
            <IconButton className="mediaGalleryArrow isNext" label="다음 이미지" onClick={() => move(1)}>
              <FontAwesomeIcon icon={faChevronRight} />
            </IconButton>
          </>
        )}
      </div>
      <div className="mediaGalleryMeta" aria-live="polite">
        <strong>{activeSlide.label}</strong>
        {hasMultipleSlides && (
          <div className="mediaGalleryPagination" aria-label="이미지 선택">
            {slides.map((slide, index) => (
              <button
                aria-label={`${slide.label} 보기`}
                aria-pressed={activeIndex === index}
                key={slide.label}
                onClick={() => setActiveIndex(index)}
                type="button"
              />
            ))}
          </div>
        )}
      </div>
    </DialogFrame>
  );
}

const statsMediaColors: Record<string, string> = {
  movie: "#55616d",
  tv: "#6d7985",
  anime: "#84909a",
  manga: "#9ca6ae",
  game: "#b1b8be",
  book: "#c7cccf"
};

const statsStatusColors: Record<TrackingStatus, string> = {
  planned: "#b7aa91",
  in_progress: "#778a9c",
  completed: "#7d9182",
  paused: "#a4a4a4",
  dropped: "#a68383"
};

function StatsScreen({ library, preferences, trackingEntries }: { library: LibraryItem[]; preferences: UserPreferences; trackingEntries: LibraryItem[] }) {
  const scored = library.filter((item) => item.score !== null);
  const mediaRatio = mediaTypes
    .map((type) => ({ key: type.value, name: type.label, value: library.filter((item) => item.media_type === type.value).length }))
    .filter((entry) => entry.value > 0);
  const progressRatio = statusOrder
    .map((status) => ({ key: status, name: statusLabels[status], value: library.filter((item) => item.status === status).length }))
    .filter((entry) => entry.value > 0);
  const mediaStatus = mediaTypes.map((type) => ({
    name: type.label,
    ...Object.fromEntries(statusOrder.map((status) => [status, library.filter((item) => item.media_type === type.value && item.status === status).length]))
  }));
  const scoreDistribution = Array.from({ length: 11 }, (_, score) => ({
    score: String(score),
    ...Object.fromEntries(
      mediaTypes.map((type) => [
        type.value,
        scored.filter((item) => item.media_type === type.value && Math.round(item.score ?? 0) === score).length
      ])
    )
  }));
  const mediaSeries = mediaTypes.map((type) => ({ key: type.value, label: type.label, color: statsMediaColors[type.value] }));
  const statusSeries = statusOrder.map((status) => ({ key: status, label: statusLabels[status], color: statsStatusColors[status] }));

  return (
    <section className="pageScreen utilityPage statsScreen statsPage">
      <PageHeading title="통계" />
      <StatsSummaryCards library={library} />

      <Suspense fallback={<div aria-label="통계 차트 불러오는 중" className="statsChartsLoading"><FontAwesomeIcon icon={faCircleNotch} spin /></div>}>
        <StatsCharts
          mediaRatio={mediaRatio}
          mediaSeries={mediaSeries}
          mediaStatus={mediaStatus}
          progressRatio={progressRatio}
          scoreDistribution={scoreDistribution}
          statusSeries={statusSeries}
        />
      </Suspense>

      <StatsPanels
        getMediaTypeLabel={getMediaTypeLabel}
        library={library}
        preferences={preferences}
        trackingEntries={trackingEntries}
      />
    </section>
  );
}

function SettingsScreen({
  activeTab,
  onTabChange,
  preferences,
  user
}: {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  preferences: UserPreferences;
  user: User;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const dataImportInputRef = useRef<HTMLInputElement>(null);
  const providersQuery = useQuery({ queryKey: ["providers"], queryFn: listProviders, enabled: user.is_staff });
  const profileMutation = useMutation({
    mutationFn: () => updateProfile(username.trim(), email.trim()),
    onSuccess: (updated) => queryClient.setQueryData(["me"], updated)
  });
  const passwordMutation = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    }
  });
  const preferencesMutation = useMutation({
    mutationFn: updatePreferences,
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  const avatarMutation = useMutation({
    mutationFn: uploadAvatar,
    onSuccess: (updated) => {
      queryClient.setQueryData(["preferences"], updated);
      setAvatarError("");
    }
  });
  const avatarDeleteMutation = useMutation({
    mutationFn: deleteAvatar,
    onSuccess: (updated) => queryClient.setQueryData(["preferences"], updated)
  });
  const updateProviderCache = (updated: Provider) => {
    queryClient.setQueryData<Provider[]>(["providers"], (providers) => providers?.map((provider) => (
      provider.provider_key === updated.provider_key ? updated : provider
    )));
  };
  const updateMutation = useMutation({
    mutationKey: providerUpdateMutationKey,
    mutationFn: ({ providerKey, patch }: { providerKey: string; patch: ProviderPatch }) => updateProvider(providerKey, patch),
    onMutate: async ({ providerKey, patch }) => {
      const enabled = patch.enabled;
      if (enabled === undefined) return undefined;
      await queryClient.cancelQueries({ queryKey: ["providers"] });
      const previousProviders = queryClient.getQueryData<Provider[]>(["providers"]);
      const previousProvider = previousProviders?.find((provider) => provider.provider_key === providerKey);
      queryClient.setQueryData<Provider[]>(["providers"], (providers) => providers?.map((provider) => (
        provider.provider_key === providerKey ? { ...provider, enabled } : provider
      )));
      return { previousProvider };
    },
    onError: (error, { providerKey }, context) => {
      const previousProvider = context?.previousProvider;
      if (previousProvider) {
        queryClient.setQueryData<Provider[]>(["providers"], (providers) => providers?.map((provider) => (
          provider.provider_key === providerKey ? previousProvider : provider
        )));
      }
      showToast(error.message || "제공자 설정을 저장하지 못했습니다", "error");
    },
    onSuccess: async (updated) => {
      updateProviderCache(updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["search"] }),
        queryClient.invalidateQueries({ queryKey: ["catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["media-structure"] })
      ]);
    }
  });
  const healthMutation = useMutation({
    mutationKey: providerHealthMutationKey,
    mutationFn: healthcheckProvider,
    onError: (error) => showToast(error.message || "제공자 상태를 확인하지 못했습니다", "error"),
    onSuccess: updateProviderCache
  });
  const pendingProviderUpdateKeys = useMutationState<string>({
    filters: { exact: true, mutationKey: providerUpdateMutationKey, status: "pending" },
    select: (mutation) => (mutation.state.variables as { providerKey: string }).providerKey
  });
  const pendingProviderHealthKeys = useMutationState<string>({
    filters: { exact: true, mutationKey: providerHealthMutationKey, status: "pending" },
    select: (mutation) => mutation.state.variables as string
  });
  const pendingProviderKeys = useMemo(
    () => new Set([...pendingProviderUpdateKeys, ...pendingProviderHealthKeys]),
    [pendingProviderHealthKeys, pendingProviderUpdateKeys]
  );
  const cacheClearMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([clearSearchCache(), clearClientImageCaches()]);
    },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["search"] });
      queryClient.removeQueries({ queryKey: ["catalog"] });
      queryClient.removeQueries({ queryKey: ["media-structure"] });
    }
  });
  const dataExportMutation = useMutation({
    mutationFn: exportUserData,
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast("데이터 백업 파일을 만들었습니다");
    }
  });
  const dataImportMutation = useMutation({
    mutationFn: importUserData,
    onSuccess: async (result) => {
      await queryClient.invalidateQueries();
      showToast(`작품 ${result.media_count}개와 기록 ${result.tracking_count}개를 불러왔습니다`);
    }
  });

  useEffect(() => setUsername(user.username), [user.username]);
  useEffect(() => setEmail(user.email), [user.email]);

  const submitProfile = (event: FormEvent) => {
    event.preventDefault();
    if (username.trim() && email.trim() && (username.trim() !== user.username || email.trim() !== user.email)) {
      profileMutation.mutate();
    }
  };
  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (newPassword && newPassword === confirmPassword) {
      passwordMutation.mutate();
    }
  };
  const patchPreferences = (patch: UserPreferencesPatch) => preferencesMutation.mutate(patch);
  const selectAvatar = async (file?: File) => {
    if (!file) return;
    setAvatarError("");
    try {
      if (!new Set(["image/png", "image/jpeg", "image/webp"]).has(file.type)) {
        throw new Error("PNG, JPEG, WebP 이미지만 사용할 수 있습니다");
      }
      if (file.size > 10 * 1024 * 1024) {
        throw new Error("10MB 이하 이미지를 선택해 주세요");
      }
      await avatarMutation.mutateAsync(file);
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : "프로필 사진을 처리하지 못했습니다");
    }
  };
  const selectDataImport = (file?: File) => {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      showToast("백업 파일은 25MB 이하만 불러올 수 있습니다", "error");
      return;
    }
    dataImportMutation.mutate(file);
  };

  return (
    <section className="pageScreen utilityPage utilityScreen settingsPage">
      <PageHeading title="설정" />
      <div className="settingsLayout">
        <nav aria-label="설정 분류" className="settingsTabs">
          <button className={activeTab === "account" ? "active" : ""} onClick={() => onTabChange("account")} type="button">계정</button>
          <button className={activeTab === "general" ? "active" : ""} onClick={() => onTabChange("general")} type="button">일반</button>
          {user.is_staff && <button className={activeTab === "users" ? "active" : ""} onClick={() => onTabChange("users")} type="button">사용자</button>}
          {user.is_staff && <button className={activeTab === "providers" ? "active" : ""} onClick={() => onTabChange("providers")} type="button">제공자</button>}
          <button className={activeTab === "advanced" ? "active" : ""} onClick={() => onTabChange("advanced")} type="button">고급</button>
          <button className={activeTab === "info" ? "active" : ""} onClick={() => onTabChange("info")} type="button">정보</button>
        </nav>

        <div className="settingsContent">
          {activeTab === "account" && (
            <div className="settingsTabPanel">
              <SettingsSection className="accountSettings" title="프로필">
                <div className="avatarEditor">
                  <UserAvatar avatar={preferences.avatar_data_url} username={user.username} />
                  <div className="avatarActions">
                    <input accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => { void selectAvatar(event.target.files?.[0]); event.currentTarget.value = ""; }} ref={avatarInputRef} type="file" />
                    <ActionButton disabled={avatarMutation.isPending} onClick={() => avatarInputRef.current?.click()} size="compact" type="button"><FontAwesomeIcon icon={faCamera} />사진 선택</ActionButton>
                    {preferences.avatar_data_url && <ActionButton className="avatarRemove" disabled={avatarDeleteMutation.isPending} onClick={() => avatarDeleteMutation.mutate()} size="compact" type="button">삭제</ActionButton>}
                  </div>
                </div>
                <form className="settingsProfileForm" onSubmit={submitProfile}>
                  <FormField label="이름">{(controlId) => <input autoComplete="username" className="formControl" id={controlId} name="username" onChange={(event) => setUsername(event.target.value)} required value={username} />}</FormField>
                  <FormField label="이메일">{(controlId) => <input autoComplete="email" className="formControl" id={controlId} name="email" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />}</FormField>
                  <ActionButton disabled={profileMutation.isPending || !email.trim() || (username.trim() === user.username && email.trim() === user.email)} type="submit">변경</ActionButton>
                </form>
                {profileMutation.error && <Notice state="error">{profileMutation.error.message}</Notice>}
                {profileMutation.isSuccess && <Notice state="success">프로필을 변경했습니다</Notice>}
                {avatarError && <Notice state="error">{avatarError}</Notice>}
                {avatarDeleteMutation.error && <Notice state="error">{avatarDeleteMutation.error.message}</Notice>}
              </SettingsSection>
              <SettingsSection title="비밀번호">
                <form className="passwordChangeForm" onSubmit={submitPassword}>
                  <input aria-hidden="true" autoComplete="username" className="credentialUsername" name="username" readOnly tabIndex={-1} value={user.email || user.username} />
                  <PasswordField autoComplete="current-password" label="현재 비밀번호" name="current-password" onChange={setCurrentPassword} value={currentPassword} />
                  <PasswordField autoComplete="new-password" label="새 비밀번호" name="new-password" onChange={setNewPassword} value={newPassword} />
                  <PasswordField autoComplete="new-password" label="새 비밀번호 확인" name="new-password-confirmation" onChange={setConfirmPassword} value={confirmPassword} />
                  <ActionButton disabled={passwordMutation.isPending || !newPassword || newPassword !== confirmPassword} type="submit">변경</ActionButton>
                </form>
                {newPassword && confirmPassword && newPassword !== confirmPassword && <Notice state="error">새 비밀번호가 일치하지 않습니다</Notice>}
                {passwordMutation.error && <Notice state="error">{passwordMutation.error.message}</Notice>}
                {passwordMutation.isSuccess && <Notice state="success">비밀번호를 변경했습니다</Notice>}
              </SettingsSection>
              <SecuritySettingsPanel username={user.email || user.username} />
            </div>
          )}

          {activeTab === "general" && (
            <div className="settingsTabPanel">
              <SettingsSection title="표시">
                <div className="settingsRows">
                  <SettingsSelectRow
                    label="날짜 형식"
                    value={preferences.date_format}
                    onChange={(value) => patchPreferences({ date_format: value as UserPreferences["date_format"] })}
                    options={[["yyyy-mm-dd", "YYYY-MM-DD"], ["yyyy.mm.dd", "YYYY.MM.DD"], ["dd/mm/yyyy", "DD/MM/YYYY"], ["mm/dd/yyyy", "MM/DD/YYYY"]]}
                  />
                  <SettingsSelectRow
                    label="시간 형식"
                    value={preferences.time_format}
                    onChange={(value) => patchPreferences({ time_format: value as UserPreferences["time_format"] })}
                    options={[["24h", "24시간"], ["12h", "12시간"]]}
                  />
                  <SettingsSelectRow
                    label="한 주 시작"
                    value={preferences.week_starts_on}
                    onChange={(value) => patchPreferences({ week_starts_on: value as UserPreferences["week_starts_on"] })}
                    options={[["monday", "월요일"], ["sunday", "일요일"], ["saturday", "토요일"]]}
                  />
                  <SettingsSelectRow
                    label="지역"
                    value={preferences.locale}
                    onChange={(value) => patchPreferences({ locale: value as UserPreferences["locale"] })}
                    options={[["ko-KR", "대한민국"], ["en-US", "미국"], ["ja-JP", "일본"]]}
                  />
                  <SettingsSelectRow
                    label="추천·연관 작품 열기"
                    value={preferences.related_link_behavior}
                    onChange={(value) => patchPreferences({ related_link_behavior: value as UserPreferences["related_link_behavior"] })}
                    options={[["internal", "Plot에서 열기"], ["external", "원본 사이트에서 열기"]]}
                  />
                </div>
                {preferencesMutation.error && <Notice state="error">{preferencesMutation.error.message}</Notice>}
              </SettingsSection>
              <SettingsSection title="기록">
                <div className="settingsRows">
                  <SettingsToggleRow
                    checked={preferences.set_finished_on_complete}
                    label="완료할 때 종료 날짜 입력"
                    onChange={(checked) => patchPreferences({ set_finished_on_complete: checked })}
                  />
                  <SettingsToggleRow
                    checked={preferences.set_started_on_progress}
                    label="진행을 시작할 때 시작 날짜 입력"
                    onChange={(checked) => patchPreferences({ set_started_on_progress: checked })}
                  />
                  <SettingsToggleRow
                    checked={preferences.complete_all_tv_seasons}
                    label="TV 본편 완료 시 공개된 모든 시즌도 완료"
                    onChange={(checked) => patchPreferences({ complete_all_tv_seasons: checked })}
                  />
                </div>
              </SettingsSection>
            </div>
          )}

          {activeTab === "users" && user.is_staff && (
            <Suspense fallback={<Notice state="loading">사용자 관리 화면을 불러오는 중입니다</Notice>}>
              <AdminUsersPanel currentUser={user} />
            </Suspense>
          )}

          {activeTab === "providers" && user.is_staff && (
            <section className="providerSettings">
              <div className="providerHeading"><h2>제공자</h2></div>
              {providersQuery.isLoading && <Notice state="loading">불러오는 중...</Notice>}
              {providersQuery.error && <Notice state="error">{providersQuery.error.message}</Notice>}
              <div className="providerList">
                {[...(providersQuery.data ?? [])].sort((a, b) => a.priority - b.priority).map((provider) => (
                  <ProviderSettingsRow
                    key={provider.provider_key}
                    pending={pendingProviderKeys.has(provider.provider_key)}
                    provider={provider}
                    onHealthcheck={() => healthMutation.mutate(provider.provider_key)}
                    onUpdate={(patch) => updateMutation.mutate({ providerKey: provider.provider_key, patch })}
                  />
                ))}
              </div>
            </section>
          )}

          {activeTab === "advanced" && (
            <div className="settingsTabPanel">
              <SettingsSection className="dataTransferSettings" title="데이터">
                <div className="cacheSettingsCopy dataTransferCopy">
                  <p>라이브러리, 시즌·에피소드 기록, 활동 이력과 표시 설정을 JSON 파일로 보관할 수 있습니다.</p>
                  <p>불러올 때 같은 작품과 회차는 파일 내용으로 갱신되며, 파일에 없는 기존 기록은 유지됩니다. 비밀번호와 보안 설정은 포함되지 않습니다.</p>
                </div>
                <div className="dataTransferActions">
                  <ActionButton disabled={dataExportMutation.isPending || dataImportMutation.isPending} onClick={() => dataExportMutation.mutate()} type="button">
                    <FontAwesomeIcon icon={faDownload} />{dataExportMutation.isPending ? "내보내는 중" : "데이터 내보내기"}
                  </ActionButton>
                  <input accept="application/json,.json" hidden onChange={(event) => { selectDataImport(event.target.files?.[0]); event.currentTarget.value = ""; }} ref={dataImportInputRef} type="file" />
                  <ActionButton className="dataImportButton" disabled={dataExportMutation.isPending || dataImportMutation.isPending} onClick={() => dataImportInputRef.current?.click()} type="button">
                    <FontAwesomeIcon icon={faUpload} />{dataImportMutation.isPending ? "불러오는 중" : "데이터 불러오기"}
                  </ActionButton>
                </div>
                {dataExportMutation.error && <Notice state="error">{dataExportMutation.error.message}</Notice>}
                {dataImportMutation.error && <Notice state="error">{dataImportMutation.error.message}</Notice>}
              </SettingsSection>
              <SettingsSection className="cacheSettings" title="캐시">
                <div className="cacheSettingsCopy">
                  <p>검색 결과와 이미지는 화면을 빠르게 열고 외부 API 서버의 부하를 줄이기 위해 캐시에 저장됩니다.</p>
                  <p>검색은 24시간, 방영 중 작품은 약 6시간, 완결 작품과 시즌은 장기 보관합니다. 결과가 오래됐다고 느껴지면 직접 삭제할 수 있습니다.</p>
                </div>
                <ActionButton className="cacheClearButton" disabled={cacheClearMutation.isPending} onClick={() => cacheClearMutation.mutate()} type="button">
                  <FontAwesomeIcon icon={faTrashCan} />{cacheClearMutation.isPending ? "삭제 중" : "캐시 삭제"}
                </ActionButton>
                {cacheClearMutation.error && <Notice state="error">{cacheClearMutation.error.message}</Notice>}
                {cacheClearMutation.isSuccess && <Notice state="success">캐시를 삭제했습니다</Notice>}
              </SettingsSection>
            </div>
          )}

          {activeTab === "info" && <InfoSettings />}
        </div>
      </div>
    </section>
  );
}

function SecuritySettingsPanel({ username }: { username: string }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const securityQuery = useQuery({ queryKey: ["security"], queryFn: getSecurityStatus });
  const [totpPassword, setTotpPassword] = useState("");
  const [passkeyPassword, setPasskeyPassword] = useState("");
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [actionCode, setActionCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [passkeyName, setPasskeyName] = useState("");

  const updateSecurity = (status: SecurityStatus) => queryClient.setQueryData(["security"], status);
  const startMutation = useMutation({
    mutationFn: () => startTotpSetup(totpPassword),
    onSuccess: (value) => { setSetup(value); setTotpPassword(""); setSetupCode(""); setRecoveryCodes([]); }
  });
  const confirmMutation = useMutation({
    mutationFn: () => confirmTotpSetup(setupCode),
    onSuccess: async (value) => {
      setRecoveryCodes(value.recovery_codes);
      setSetup(null);
      setSetupCode("");
      await queryClient.invalidateQueries({ queryKey: ["security"] });
      showToast("2단계 인증을 설정했습니다");
    }
  });
  const disableMutation = useMutation({
    mutationFn: () => disableTotp(totpPassword, actionCode),
    onSuccess: (status) => {
      updateSecurity(status);
      setTotpPassword("");
      setActionCode("");
      setRecoveryCodes([]);
      showToast("2단계 인증을 해제했습니다");
    }
  });
  const recoveryMutation = useMutation({
    mutationFn: () => regenerateRecoveryCodes(totpPassword, actionCode),
    onSuccess: async (value) => {
      setRecoveryCodes(value.recovery_codes);
      setTotpPassword("");
      setActionCode("");
      await queryClient.invalidateQueries({ queryKey: ["security"] });
      showToast("복구 코드를 새로 발급했습니다");
    }
  });
  const passkeyMutation = useMutation({
    mutationFn: () => registerPasskey(passkeyPassword, passkeyName),
    onSuccess: async () => {
      setPasskeyPassword("");
      setPasskeyName("");
      await queryClient.invalidateQueries({ queryKey: ["security"] });
      showToast("패스키를 추가했습니다");
    }
  });
  const passkeyDeleteMutation = useMutation({
    mutationFn: (passkeyId: number) => deletePasskey(passkeyId, passkeyPassword),
    onSuccess: (status) => {
      updateSecurity(status);
      setPasskeyPassword("");
      showToast("패스키를 삭제했습니다");
    }
  });
  const status = securityQuery.data;
  const totpError = startMutation.error
    ?? confirmMutation.error
    ?? disableMutation.error
    ?? recoveryMutation.error
    ?? securityQuery.error;
  const passkeyError = passkeyMutation.error ?? passkeyDeleteMutation.error;

  return (
    <>
      <SettingsSection
        className="securitySettings"
        description="인증 앱에서 생성되는 일회용 코드로 계정을 한 번 더 보호합니다."
        headingActions={status?.totp_enabled && <span className="securityBadge">사용 중</span>}
        title="2단계 인증"
      >
        {securityQuery.isLoading ? <span className="settingsMuted">보안 설정을 불러오는 중…</span> : status?.totp_enabled ? (
          <>
            <p className="settingsMuted">남은 복구 코드 {status.recovery_codes_remaining}개</p>
            <form className="securityActionForm" onSubmit={(event) => event.preventDefault()}>
              <input aria-hidden="true" autoComplete="username" className="credentialUsername" name="username" readOnly tabIndex={-1} value={username} />
              <FormField label="현재 비밀번호">{(controlId) => <input autoComplete="current-password" className="formControl" id={controlId} name="password" onChange={(event) => setTotpPassword(event.target.value)} type="password" value={totpPassword} />}</FormField>
              <FormField label="인증 또는 복구 코드">{(controlId) => <input autoComplete="one-time-code" className="formControl" id={controlId} name="one-time-code" onChange={(event) => setActionCode(event.target.value)} value={actionCode} />}</FormField>
              <div className="securityButtons">
                <ActionButton disabled={!totpPassword || !actionCode || recoveryMutation.isPending} onClick={() => recoveryMutation.mutate()} type="button">복구 코드 재발급</ActionButton>
                <ActionButton className="dangerButton" disabled={!totpPassword || !actionCode || disableMutation.isPending} onClick={() => disableMutation.mutate()} type="button">2FA 끄기</ActionButton>
              </div>
            </form>
          </>
        ) : setup ? (
          <div className="totpSetup">
            <img alt="인증 앱 등록용 QR 코드" src={setup.qr_code_data_url} />
            <div>
              <p>QR 코드를 인증 앱으로 스캔한 뒤 표시되는 6자리 코드를 입력하세요.</p>
              <code>{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
              <FormField label="인증 코드">{(controlId) => <input autoComplete="one-time-code" autoFocus className="formControl" id={controlId} inputMode="numeric" name="one-time-code" onChange={(event) => setSetupCode(event.target.value)} value={setupCode} />}</FormField>
              <ActionButton disabled={!setupCode || confirmMutation.isPending} onClick={() => confirmMutation.mutate()} type="button">설정 완료</ActionButton>
            </div>
          </div>
        ) : (
          <form className="securityActionForm compact" onSubmit={(event) => { event.preventDefault(); startMutation.mutate(); }}>
            <input aria-hidden="true" autoComplete="username" className="credentialUsername" name="username" readOnly tabIndex={-1} value={username} />
            <FormField label="현재 비밀번호">{(controlId) => <input autoComplete="current-password" className="formControl" id={controlId} name="password" onChange={(event) => setTotpPassword(event.target.value)} type="password" value={totpPassword} />}</FormField>
            <ActionButton disabled={!totpPassword || startMutation.isPending} type="submit">인증 앱 설정</ActionButton>
          </form>
        )}
        {!!recoveryCodes.length && (
          <div className="recoveryCodes">
            <div className="recoveryCodesCopy">
              <strong>복구 코드를 안전한 곳에 보관하세요.</strong>
              <p>각 코드는 한 번만 사용할 수 있으며, 이 화면을 닫으면 다시 볼 수 없습니다.</p>
            </div>
            <div className="recoveryCodesList">{recoveryCodes.map((code) => <code key={code}>{code}</code>)}</div>
            <ActionButton onClick={() => setRecoveryCodes([])} type="button">보관 완료</ActionButton>
          </div>
        )}
        {totpError && <Notice state="error">{totpError.message}</Notice>}
      </SettingsSection>

      <SettingsSection className="securitySettings" description="지문, 얼굴 인식 또는 기기 잠금으로 비밀번호 없이 로그인합니다. 운영 환경에서는 HTTPS가 필요합니다." title="패스키">
        <form className="passkeyAddForm" onSubmit={(event) => { event.preventDefault(); passkeyMutation.mutate(); }}>
          <input aria-hidden="true" autoComplete="username" className="credentialUsername" name="username" readOnly tabIndex={-1} value={username} />
          <FormField label="패스키 이름">{(controlId) => <input autoComplete="off" className="formControl" id={controlId} maxLength={80} name="passkey-name" onChange={(event) => setPasskeyName(event.target.value)} placeholder="1Password" value={passkeyName} />}</FormField>
          <FormField label="현재 비밀번호">{(controlId) => <input autoComplete="current-password" className="formControl" id={controlId} name="password" onChange={(event) => setPasskeyPassword(event.target.value)} type="password" value={passkeyPassword} />}</FormField>
          <ActionButton disabled={!passkeyPassword || passkeyMutation.isPending} type="submit"><FontAwesomeIcon icon={faKey} />패스키 추가</ActionButton>
        </form>
        <div className="passkeyList">
          {status?.passkeys.map((passkey) => (
            <div className="passkeyRow" key={passkey.id}>
              <span className="passkeyIcon"><FontAwesomeIcon icon={faKey} /></span>
              <div><strong>{passkey.name}</strong><span>{new Date(passkey.created_at).toLocaleDateString()} 등록{passkey.last_used_at ? ` · 최근 사용 ${new Date(passkey.last_used_at).toLocaleDateString()}` : ""}</span></div>
              <IconButton label={`${passkey.name} 삭제`} disabled={!passkeyPassword || passkeyDeleteMutation.isPending} onClick={() => passkeyDeleteMutation.mutate(passkey.id)}><FontAwesomeIcon icon={faTrashCan} /></IconButton>
            </div>
          ))}
          {status && !status.passkeys.length && <span className="settingsMuted">등록된 패스키가 없습니다.</span>}
        </div>
        {passkeyError && <Notice state="error">{passkeyError.message}</Notice>}
      </SettingsSection>
    </>
  );
}

function PasswordField({ autoComplete, label, name, onChange, value }: { autoComplete: string; label: string; name: string; onChange: (value: string) => void; value: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <FormField className="passwordField" label={label}>{(controlId) =>
      <span className="passwordInput">
        <input autoComplete={autoComplete} className="formControl" id={controlId} name={name} onChange={(event) => onChange(event.target.value)} required type={visible ? "text" : "password"} value={value} />
        <IconButton label={visible ? "비밀번호 숨기기" : "비밀번호 보기"} onClick={() => setVisible((current) => !current)} title={visible ? "숨기기" : "보기"}><FontAwesomeIcon icon={visible ? faEyeSlash : faEye} /></IconButton>
      </span>
    }
    </FormField>
  );
}

function InfoSettings() {
  const versionLabel = APP_VERSION === "development" ? "개발 빌드" : `버전 ${APP_VERSION}`;
  return (
    <div className="settingsTabPanel aboutSettings">
      <SettingsSection className="aboutIntro">
        <div><h2>Plot</h2><p>개인 미디어 기록을 관리하는 오픈소스 미디어 트래커입니다.</p><span>{versionLabel}</span></div>
      </SettingsSection>
      <SettingsSection title="데이터 제공자">
        <div className="aboutCredits">
          <a href="https://www.themoviedb.org" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoTmdb" alt="The Movie Database" src="/assets/logo-tmdb.svg" /></span><span className="aboutCreditCopy">This product uses the TMDB API but is not endorsed or certified by TMDB.</span></a>
          <a href="https://www.igdb.com" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoIgdb" alt="IGDB" src="/assets/logo-igdb.svg" /></span><span className="aboutCreditCopy">Game metadata and images powered by IGDB.com</span></a>
          <a href="https://anilist.co" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoAnilist" alt="AniList" src="/assets/logo-anilist.svg" /></span><span className="aboutCreditCopy">This product uses the AniList API but is not affiliated with, endorsed by, or sponsored by AniList.</span></a>
          <a href="https://openlibrary.org" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoOpenLibrary" alt="Open Library" src="/assets/logo-open-library.svg" /></span><span className="aboutCreditCopy">Data provided by Open Library (https://openlibrary.org)</span></a>
          <a href="https://developers.kakao.com/docs/latest/ko/daum-search/dev-guide#search-book" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">Kakao Books</strong></span><span className="aboutCreditCopy">도서 검색 결과와 메타데이터는 Kakao 검색 API를 통해 제공됩니다.</span></a>
          <a href="https://developers.naver.com/docs/serviceapi/search/book/book.md" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">NAVER Books</strong></span><span className="aboutCreditCopy">도서 검색 결과와 메타데이터는 NAVER 검색 API를 통해 제공됩니다.</span></a>
          <a href="https://www.nl.go.kr/NL/contents/N31101010000.do" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">국립중앙도서관</strong></span><span className="aboutCreditCopy">도서 데이터는 국립중앙도서관 Open API를 통해 제공됩니다.</span></a>
        </div>
      </SettingsSection>
      <SettingsSection title="오픈소스 라이선스">
        <div className="aboutCredits">
          <a href="/licenses/pretendard-jp-OFL-1.1.txt" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><strong className="aboutCreditName">Pretendard JP</strong></span><span className="aboutCreditCopy">Copyright © 2021 Kil Hyung-jin. SIL Open Font License 1.1에 따라 제공됩니다.</span></a>
          <a href="/licenses/font-awesome-free.txt" rel="noreferrer" target="_blank"><span className="aboutCreditLogo"><img className="aboutCreditLogoFontAwesome" alt="Font Awesome" src="/assets/logo-font-awesome.svg" /></span><span className="aboutCreditCopy">Font Awesome Free SVG 아이콘은 CC BY 4.0, 관련 코드는 MIT License에 따라 제공됩니다.</span></a>
        </div>
      </SettingsSection>
    </div>
  );
}

function SettingsSelectRow({
  label,
  onChange,
  options,
  value
}: {
  label: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
  value: string;
}) {
  return (
    <label className="settingsRow">
      <strong>{label}</strong>
      <select onChange={(event) => onChange(event.target.value)} value={value}>
        {options.map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  );
}

function SettingsToggleRow({
  checked,
  label,
  onChange
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="settingsRow toggleSettingsRow">
      <strong>{label}</strong>
      <Switch checked={checked} label={label} onChange={(event) => onChange(event.target.checked)} />
    </div>
  );
}

function ProviderSettingsRow({
  pending,
  provider,
  onHealthcheck,
  onUpdate
}: {
  pending: boolean;
  provider: Provider;
  onHealthcheck: () => void;
  onUpdate: (patch: ProviderPatch) => void;
}) {
  const currentLocale = typeof provider.settings.locale === "string" ? provider.settings.locale : "";
  const credentialFields = providerCredentialFields[provider.provider_key] ?? [];
  const [priority, setPriority] = useState(String(provider.priority));
  const [locale, setLocale] = useState(currentLocale);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);

  useEffect(() => setPriority(String(provider.priority)), [provider.priority]);
  useEffect(() => setLocale(currentLocale), [currentLocale]);

  const commitPriority = () => {
    const next = Math.max(0, Number(priority) || 0);
    if (next !== provider.priority) {
      onUpdate({ priority: next });
    }
  };
  const commitLocale = () => {
    if (locale !== currentLocale) {
      onUpdate({ settings: { ...provider.settings, locale } });
    }
  };
  const hasCredentialChanges = credentialFields.some((field) => credentials[field.key]?.trim());
  const submitCredentials = (event: FormEvent) => {
    event.preventDefault();
    const updates = Object.fromEntries(
      credentialFields
        .map((field) => [field.key, credentials[field.key]?.trim() ?? ""])
        .filter(([, value]) => value)
    );
    if (Object.keys(updates).length) {
      onUpdate({ credentials: updates });
      setCredentials({});
    }
  };

  return (
    <article aria-busy={pending} className="providerRow">
      <header>
        <div className="providerIdentity">
          <strong>{provider.display_name}</strong>
          <span>{provider.media_types.map(getMediaTypeLabel).join(" · ")}{credentialFields.length ? ` · ${provider.credentials_configured ? "연결됨" : "연결 필요"}` : ""}</span>
        </div>
        <div className="providerHeaderActions">
          <span className={`providerHealthState health-${provider.last_health_status}`}><i aria-hidden="true" />{getProviderHealthLabel(provider.last_health_status)}</span>
          <IconButton className="providerIconButton" disabled={pending} label="제공자 상태 확인" onClick={onHealthcheck} title="상태 확인"><FontAwesomeIcon icon={faRotate} /></IconButton>
          <ActionButton className="providerManageButton" onClick={() => setExpanded((value) => !value)} size="compact" type="button"><FontAwesomeIcon icon={faKey} />{expanded ? "닫기" : "설정"}</ActionButton>
          <Switch
            checked={provider.enabled}
            className="providerToggle"
            disabled={pending}
            label={`${provider.display_name} 활성화`}
            onChange={(event) => onUpdate({ enabled: event.target.checked })}
          />
        </div>
      </header>
      {expanded && (
        <div className="providerDetails">
          <div className="providerControls">
            <FormField label="검색 순서">{(controlId) => <input className="formControl" disabled={pending} id={controlId} min="0" onBlur={commitPriority} onChange={(event) => setPriority(event.target.value)} type="number" value={priority} />}</FormField>
            <FormField label="결과 언어">{(controlId) => <input className="formControl" disabled={pending} id={controlId} onBlur={commitLocale} onChange={(event) => setLocale(event.target.value)} placeholder="기본값" value={locale} />}</FormField>
          </div>
          {provider.provider_key === "national-library-korea" && (
            <a className="providerHelpLink" href="https://www.nl.go.kr/NL/contents/N31101010000.do" rel="noreferrer" target="_blank">
              인증키 발급 안내<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </a>
          )}
          {!!credentialFields.length && (
            <form className="providerCredentials" onSubmit={submitCredentials}>
              <div className="providerCredentialFields">
                {credentialFields.map((field) => (
                  <FormField key={field.key} label={field.label}>{(controlId) =>
                    <input
                      autoComplete="new-password"
                      className="formControl"
                      disabled={pending}
                      id={controlId}
                      onChange={(event) => setCredentials((current) => ({ ...current, [field.key]: event.target.value }))}
                      placeholder={provider.credentials_configured ? "변경하지 않음" : ""}
                      type="password"
                      value={credentials[field.key] ?? ""}
                    />
                  }
                  </FormField>
                ))}
              </div>
              <div className="providerCredentialActions">
                {provider.credentials_configured && (
                  <ActionButton disabled={pending} onClick={() => onUpdate({ clear_credentials: true })} size="compact" type="button">
                    <FontAwesomeIcon icon={faTrashCan} />연결 해제
                  </ActionButton>
                )}
                <ActionButton disabled={pending || !hasCredentialChanges} size="compact" type="submit"><FontAwesomeIcon icon={faKey} />저장</ActionButton>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

function PosterShelf({
  title,
  items,
  loading,
  emptyLabel,
  layout = "rail",
  onOpenDetail,
  preferences,
  quickProgress = false,
  seasonTrackingsByMedia,
  showDateMetadata = false,
  showStatusIcon = false,
  trackingNumbers
}: {
  title: string;
  items: LibraryItem[];
  loading: boolean;
  emptyLabel: string;
  layout?: "grid" | "rail";
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  quickProgress?: boolean;
  seasonTrackingsByMedia?: Map<number, LibraryItem[]>;
  showDateMetadata?: boolean;
  showStatusIcon?: boolean;
  trackingNumbers?: Map<number, number>;
}) {
  const showStandaloneTitle = Boolean(title) && (loading || !items.length || layout === "grid");
  return (
    <section className="posterShelf">
      {showStandaloneTitle && <h2>{title}</h2>}
      {loading && <Notice state="loading">불러오는 중입니다.</Notice>}
      {!loading && !items.length && emptyLabel && <Notice>{emptyLabel}</Notice>}
      {!loading && !!items.length && (
        layout === "grid"
          ? <PosterGrid items={items} preferences={preferences} seasonTrackingsByMedia={seasonTrackingsByMedia} showDateMetadata={showDateMetadata} showStatusIcon={showStatusIcon} trackingNumbers={trackingNumbers} onOpenDetail={onOpenDetail} />
          : (
              <DragScrollRail className="posterRail" heading={title ? <h2>{title}</h2> : undefined} itemCount={items.length} label={title || "작품 목록"}>
                {items.map((item) => (
                  <PosterCard item={item} key={item.id} preferences={preferences} quickProgress={quickProgress} seasonTrackings={seasonTrackingsByMedia?.get(item.media_id)} showDateMetadata={showDateMetadata} showStatusIcon={showStatusIcon} trackingNumber={trackingNumbers?.get(item.id)} onOpen={() => onOpenDetail(item.id)} />
                ))}
              </DragScrollRail>
            )
      )}
    </section>
  );
}

function PosterGrid({
  items,
  onOpenDetail,
  preferences,
  seasonTrackingsByMedia,
  showDateMetadata = true,
  showStatusIcon = true,
  trackingNumbers
}: {
  items: LibraryItem[];
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  seasonTrackingsByMedia?: Map<number, LibraryItem[]>;
  showDateMetadata?: boolean;
  showStatusIcon?: boolean;
  trackingNumbers?: Map<number, number>;
}) {
  return (
    <div className="posterGrid" role="list">
      {items.map((item) => (
        <PosterCard
          item={item}
          key={item.id}
          preferences={preferences}
          quickProgress={false}
          seasonTrackings={seasonTrackingsByMedia?.get(item.media_id)}
          showDateMetadata={showDateMetadata}
          showStatusIcon={showStatusIcon}
          trackingNumber={trackingNumbers?.get(item.id)}
          onOpen={() => onOpenDetail(item.id)}
        />
      ))}
    </div>
  );
}

function PosterCard({
  item,
  onOpen,
  preferences,
  quickProgress,
  seasonTrackings,
  showDateMetadata,
  showStatusIcon,
  trackingNumber
}: {
  item: LibraryItem;
  onOpen: () => void;
  preferences: UserPreferences;
  quickProgress: boolean;
  seasonTrackings?: LibraryItem[];
  showDateMetadata: boolean;
  showStatusIcon: boolean;
  trackingNumber?: number;
}) {
  const queryClient = useQueryClient();
  const progress = getProgressPercent(item);
  const posterDate = getPosterDate(item, preferences);
  const progressMutation = useMutation({
    mutationFn: (delta: -1 | 1) => adjustLibraryProgress(item.id, delta),
    onSuccess: (updated) => {
      queryClient.setQueryData<LibraryItem[]>(["library"], (current) => current?.map((entry) => entry.id === updated.id ? updated : entry));
      queryClient.setQueryData(["library", updated.id], updated);
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["media-trackings", updated.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-events", updated.media_id] });
    }
  });
  const showQuickProgress = quickProgress && item.status === "in_progress";
  const summaryText = getPosterSummaryText(item, trackingNumber);
  const lastSeason = seasonTrackings?.length ? seasonTrackings[seasonTrackings.length - 1] : undefined;
  const currentSeason = seasonTrackings?.find((season) => season.status === "in_progress")
    ?? seasonTrackings?.find((season) => season.status === "paused")
    ?? seasonTrackings?.find((season) => season.status === "planned")
    ?? lastSeason;
  return (
    <article className="posterCardSlot">
      <button aria-label={`${item.title}: ${summaryText}`} className="posterCard" onClick={onOpen} type="button">
        <span className="posterArtwork">
          {item.poster_url ? <img alt="" loading="lazy" src={item.poster_url} /> : <span className="posterPlaceholder">{getMediaTypeLabel(item.media_type).slice(0, 2)}</span>}
          {(showStatusIcon || showDateMetadata && posterDate) && (
            <span className="posterStatusMetadata">
              {showStatusIcon && <span className={`posterStatusIcon status-${item.status}`} title={getStatusLabel(item.status)}><FontAwesomeIcon icon={getStatusIcon(item.status)} /></span>}
              {showDateMetadata && posterDate && <time>{posterDate}</time>}
            </span>
          )}
          {item.status !== "completed" && (progress > 0 || showQuickProgress) && (
            <span className="posterProgress" aria-hidden="true">
              <span style={{ transform: `scaleX(${progress / 100})` }} />
            </span>
          )}
        </span>
        <PosterCardTitle
          badge={item.media_type === "tv" && item.season_number === null && currentSeason ? `시즌 ${currentSeason.season_number}` : undefined}
          title={item.title}
        />
      </button>
      <div
        aria-label={showQuickProgress ? `${item.title} 진행량 빠른 변경` : undefined}
        className={`posterMetaRow${showQuickProgress ? " hasQuickProgress" : ""}`}
        role={showQuickProgress ? "group" : undefined}
      >
        {showQuickProgress && (
          <button
            aria-label={`${item.title} 진행량 1 감소`}
            className="posterQuickProgress"
            disabled={progressMutation.isPending || item.progress <= 0}
            onClick={() => progressMutation.mutate(-1)}
            type="button"
          >
            −
          </button>
        )}
        <span className="posterSummary">
          {showQuickProgress ? <PosterProgressValue item={item} /> : <PosterTrackingSummary item={item} trackingNumber={trackingNumber} />}
        </span>
        {showQuickProgress && (
          <button
            aria-label={`${item.title} 진행량 1 증가`}
            className="posterQuickProgress"
            disabled={progressMutation.isPending || (item.total !== null && item.progress >= item.total)}
            onClick={() => progressMutation.mutate(1)}
            type="button"
          >
            +
          </button>
        )}
      </div>
      {progressMutation.error && <span className="posterQuickProgressError" role="alert">변경 실패</span>}
    </article>
  );
}

function PosterCardTitle({ badge, title }: { badge?: string; title: string }) {
  return (
    <span className="posterCardTitle">
      <strong>{title}</strong>
      {badge && <span className="posterSeasonBadge">{badge}</span>}
    </span>
  );
}

function PosterTrackingSummary({ item, trackingNumber }: { item: LibraryItem; trackingNumber?: number }) {
  const completedPlaytime = item.media_type === "game" && item.progress > 0 ? ` · ${formatHours(item.progress)}` : "";
  return (
    <>
      {item.media_type !== "game" && item.media_type !== "boardgame" && trackingNumber && trackingNumber > 1 && <>{trackingNumber}회차 · </>}
      {item.status === "completed"
        ? <>{statusLabels.completed}{completedPlaytime}{item.score !== null && <> · <FontAwesomeIcon icon={faStar} /> {item.score}</>}</>
        : getShortProgress(item)}
    </>
  );
}

function PosterProgressValue({ item }: { item: LibraryItem }) {
  return (
    <span className="posterProgressValue">
      <span>{getProgressUnit(item)}</span>
      <NumberFlow
        format={{ maximumFractionDigits: item.media_type === "game" ? 1 : 0, useGrouping: false }}
        isolate
        opacityTiming={numberFlowOpacityTiming}
        spinTiming={numberFlowTransformTiming}
        transformTiming={numberFlowTransformTiming}
        value={item.progress}
        willChange
      />
      {item.total !== null && (
        <>
          <span>/</span>
          <NumberFlow
            format={{ useGrouping: false }}
            opacityTiming={numberFlowOpacityTiming}
            spinTiming={numberFlowTransformTiming}
            transformTiming={numberFlowTransformTiming}
            value={item.total}
          />
        </>
      )}
    </span>
  );
}

function DetailScreen({
  entryId,
  initialSeason,
  onEntryChanged,
  onOpenCatalog,
  onSeasonChanged,
  preferences
}: {
  entryId: number;
  initialSeason?: string;
  onEntryChanged: (nextEntry: LibraryItem | null) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onSeasonChanged: (season: string) => void;
  preferences: UserPreferences;
}) {
  const queryClient = useQueryClient();
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LibraryItem | null>(null);
  const [editingFocus, setEditingFocus] = useState<"score" | null>(null);
  const [creatingRecord, setCreatingRecord] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState(initialSeason ?? "");
  const [deletedEntryIds, setDeletedEntryIds] = useState<Set<number>>(() => new Set());
  const openTrackingEditor = (entry: LibraryItem, focus: "score" | null = null) => {
    setEditingFocus(focus);
    setEditingEntry(entry);
  };
  const closeTrackingEditor = () => {
    setEditingEntry(null);
    setEditingFocus(null);
  };
  const itemQuery = useQuery({ queryKey: ["library", entryId], queryFn: () => getLibraryItem(entryId) });
  const trackingsQuery = useQuery({
    queryKey: ["media-trackings", itemQuery.data?.media_id],
    queryFn: () => listMediaTrackings(itemQuery.data!.media_id),
    enabled: !!itemQuery.data
  });
  const eventsQuery = useQuery({
    queryKey: ["media-events", itemQuery.data?.media_id],
    queryFn: () => listMediaEvents(itemQuery.data!.media_id),
    enabled: !!itemQuery.data && activityOpen
  });
  const baseStructureQuery = useQuery({
    queryKey: ["media-structure", itemQuery.data?.media_id, "base"],
    queryFn: () => getLibraryStructure(entryId),
    enabled: !!itemQuery.data,
    staleTime: mediaClientCacheTtl(itemQuery.data),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const effectiveGroup = selectedGroup || baseStructureQuery.data?.selected_group || "";
  const seasonStructureQuery = useQuery({
    queryKey: ["media-structure", itemQuery.data?.media_id, "group", effectiveGroup],
    queryFn: () => getLibraryStructure(entryId, effectiveGroup),
    enabled: !!itemQuery.data && !!effectiveGroup && effectiveGroup !== baseStructureQuery.data?.selected_group,
    placeholderData: (previous) => previous,
    staleTime: mediaClientCacheTtl(itemQuery.data),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structure = useMemo(() => {
    const base = baseStructureQuery.data;
    if (!base) return undefined;
    const selected = effectiveGroup === base.selected_group ? undefined : seasonStructureQuery.data;
    if (!selected) return base;
    return {
      ...base,
      ...selected,
      groups: base.groups.map((group) => selected.groups.find((item) => item.id === group.id) ?? group),
      related: base.related.length ? base.related : selected.related
    };
  }, [baseStructureQuery.data, effectiveGroup, seasonStructureQuery.data]);
  const refreshMutation = useMutation({
    mutationFn: () => refreshLibraryItem(entryId),
    onSuccess: (updated) => {
      queryClient.setQueryData(["library", entryId], updated);
      queryClient.invalidateQueries({ queryKey: ["library"] });
      queryClient.invalidateQueries({ queryKey: ["media-trackings", updated.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-events", updated.media_id] });
      queryClient.invalidateQueries({ queryKey: ["media-structure", updated.media_id] });
      setSelectedGroup(initialSeason ?? "");
    }
  });

  useEffect(() => {
    setSelectedGroup(initialSeason ?? "");
    setDeletedEntryIds(new Set());
    setActivityOpen(false);
  }, [entryId, initialSeason]);

  const item = itemQuery.data;
  const requestedSeasonNumber = initialSeason !== undefined && /^\d+$/.test(initialSeason) ? Number(initialSeason) : null;
  const isSeasonDetail = item?.media_type === "tv" && requestedSeasonNumber !== null;
  const related = useMemo(() => {
    if (!item) {
      return [];
    }
    const all = trackingsQuery.data ?? [];
    const entries = all.filter((entry) =>
      entry.media_id === item.media_id
      && entry.season_number === (isSeasonDetail ? requestedSeasonNumber : null)
      && !deletedEntryIds.has(entry.id)
    );
    if (!isSeasonDetail && !deletedEntryIds.has(item.id) && !entries.some((entry) => entry.id === item.id)) {
      entries.push(item);
    }
    return sortTrackingEntries(entries);
  }, [deletedEntryIds, isSeasonDetail, item, requestedSeasonNumber, trackingsQuery.data]);

  if (itemQuery.isLoading) {
    return (
      <section className="pageScreen">
        <Notice state="loading">상세 정보를 불러오는 중입니다.</Notice>
      </section>
    );
  }

  if (itemQuery.error || !item) {
    return (
      <section className="pageScreen">
        <Notice state="error">{itemQuery.error?.message ?? "상세 정보를 불러오지 못했습니다."}</Notice>
      </section>
    );
  }

  const latest = related[0] ?? null;
  const selectedSeason = isSeasonDetail
    ? structure?.groups.find((group) => group.id === effectiveGroup)
    : undefined;
  const seasonMetadata: LibraryItem = isSeasonDetail ? {
    ...item,
    title: `${item.title} · ${selectedSeason?.title || `시즌 ${requestedSeasonNumber}`}`,
    poster_url: selectedSeason?.poster_url || item.poster_url,
    release_date: selectedSeason?.release_date || "",
    release_year: selectedSeason?.release_date ? Number(selectedSeason.release_date.slice(0, 4)) || null : null,
    episode_count: selectedSeason?.item_count ?? null,
    total: selectedSeason?.item_count ?? null,
    description: selectedSeason?.description || "",
    end_date: selectedSeason?.end_date || "",
    media_status: selectedSeason?.media_status || "",
    average_score: selectedSeason?.average_score ?? null,
    duration_minutes: selectedSeason?.duration_minutes ?? null,
    media_format: "",
    source: "",
    studios: [],
    creators: [],
    language: "",
    season_number: requestedSeasonNumber,
    season_title: selectedSeason?.title || `시즌 ${requestedSeasonNumber}`,
    season_poster_url: selectedSeason?.poster_url || ""
  } : item;
  const isGame = item.media_type === "game" || item.media_type === "boardgame";
  const visibleRecords = isGame ? (latest ? [latest] : []) : related;
  const detailRows = getDetailRows(seasonMetadata, { includeAverageScore: false });
  const hasTimeToBeat = item.media_type === "game" && hasGameTimeToBeat(item);
  const characters = item.characters ?? [];
  const visibleEvents = (eventsQuery.data ?? []).filter((event) => related.some((entry) => entry.id === event.entry_id));
  const handleDeleted = (deletedEntryId: number) => {
    const remaining = related.filter((entry) => entry.id !== deletedEntryId);
    setDeletedEntryIds((current) => new Set(current).add(deletedEntryId));
    if (deletedEntryId === entryId && remaining.length) {
      onEntryChanged(remaining[0]);
    } else if (deletedEntryId === entryId) {
      queryClient.removeQueries({ exact: true, queryKey: ["library", entryId] });
      onEntryChanged(null);
    }
  };
  return (
    <section className="detailScreen">
      <MediaHero
        actions={(
          <>
            {latest
              ? <StatusControls entry={latest} onEdit={() => openTrackingEditor(latest)} />
              : isSeasonDetail && <ActionButton onClick={() => setCreatingRecord(true)} type="button"><FontAwesomeIcon icon={faPlus} />기록 추가</ActionButton>}
            {isRefreshableProvider(item.provider) && (
              <IconButton className="metadataRefreshButton" disabled={refreshMutation.isPending} label="작품 정보 새로 고침" onClick={() => refreshMutation.mutate()} title="작품 정보 새로 고침">
                <FontAwesomeIcon icon={faRotate} spin={refreshMutation.isPending} />
              </IconButton>
            )}
          </>
        )}
        metadata={seasonMetadata}
        originalTitle={item.original_title}
        posterUrl={seasonMetadata.poster_url}
        scoreSummary={<HeroScoreSummary item={seasonMetadata} personalScore={latest?.score ?? null} onPersonalScoreClick={latest ? () => openTrackingEditor(latest, "score") : undefined} />}
        title={seasonMetadata.title}
        onReadMore={() => setSynopsisOpen(true)}
      />

      {refreshMutation.error && <div className="detailRefreshNotice"><Notice state="error">{refreshMutation.error.message}</Notice></div>}

      <div className={`detailBody libraryDetailBody${isGame ? " isGameDetail" : ""}${hasTimeToBeat ? " hasTimeToBeat" : ""}`} data-testid="detail-layout">
        <div className={`detailPrimary${hasTimeToBeat ? " hasTimeToBeat" : ""}`}>
          <section className="recordsSection detailSection">
            <DragScrollRail
              actions={(
                <div className="detailHeadingActions">
                  <button className="activityHistoryButton" onClick={() => setActivityOpen(true)} type="button">활동 히스토리</button>
                  {!isGame && <IconButton label="기록 추가" onClick={() => setCreatingRecord(true)}><FontAwesomeIcon icon={faPlus} /></IconButton>}
                </div>
              )}
              className="recordRail"
              heading={<h2>{getRecordSectionLabel(item.media_type)}</h2>}
              headingClassName="detailSectionHeading"
              itemCount={visibleRecords.length}
              label={getRecordSectionLabel(item.media_type)}
            >
              {visibleRecords.map((entry) => isGame ? (
                <article className="recordCard gameRecordCard" key={entry.id}>
                  <button aria-label="플레이 기록 수정" className="recordCardEditTarget" onClick={() => openTrackingEditor(entry)} type="button" />
                  <header>
                    <span className="recordStatusBadge" data-status={entry.status}>{getStatusLabel(entry.status)}</span>
                  </header>
                  <div className="gameRecordMetric">
                    <p className="gamePlaytimeValue"><strong>{formatHourValue(entry.progress)}</strong><small>시간</small></p>
                  </div>
                  <div className="gameRecordFoot">
                    <span><FontAwesomeIcon icon={faCalendarDays} />{formatDateRange(entry.started_on, entry.finished_on, preferences, entry.started_on_unknown, entry.finished_on_unknown)}</span>
                  </div>
                </article>
              ) : (
                <article className="recordCard" key={entry.id}>
                  <button aria-label="시청 기록 수정" className="recordCardEditTarget" onClick={() => openTrackingEditor(entry)} type="button" />
                  <header>
                    <strong>{getStatusLabel(entry.status)}{entry.playthrough > 1 ? ` · ${entry.playthrough}회차` : ""}</strong>
                  </header>
                  <span><FontAwesomeIcon icon={faCalendarDays} />{formatDateRange(entry.started_on, entry.finished_on, preferences, entry.started_on_unknown, entry.finished_on_unknown)}</span>
                  {entry.status === "completed" ? (
                    <span><FontAwesomeIcon icon={faStar} />{entry.score !== null ? entry.score : "점수 없음"}</span>
                  ) : (
                    <span><FontAwesomeIcon icon={faHourglassHalf} />{getRecordProgressText(entry)}</span>
                  )}
                </article>
              ))}
            </DragScrollRail>
            {trackingsQuery.error && <Notice state="error">{trackingsQuery.error.message}</Notice>}
            {!visibleRecords.length && <div className="emptyRecordsNotice"><Notice>아직 기록이 없습니다</Notice></div>}
          </section>

          {hasTimeToBeat && <GameTimeToBeatSection metadata={item} />}
          {!!characters.length && <CharacterSection characters={characters} />}
        </div>

        <div className="detailAside">
          <section className="factsSection detailSection">
            <h2>작품 정보</h2>
            <dl className="factList">
              {detailRows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
              <div>
                <dt>공급자</dt>
                <dd>{item.external_url ? <a href={item.external_url} rel="noreferrer" target="_blank">{providerNames[item.provider] ?? item.provider}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a> : providerNames[item.provider] ?? item.provider}</dd>
              </div>
            </dl>
          </section>
        </div>

      </div>
      <DetailStructureSection
        error={baseStructureQuery.error?.message ?? seasonStructureQuery.error?.message}
        fetching={seasonStructureQuery.isFetching}
        item={item}
        loading={baseStructureQuery.isLoading}
        preferences={preferences}
        seasonDetail={isSeasonDetail}
        seasonNumber={requestedSeasonNumber}
        seasonTrackings={trackingsQuery.data ?? []}
        selectedGroup={effectiveGroup}
        structure={structure}
        onOpenRelated={(related, provider) => onOpenCatalog(relatedToSearchResult(related, provider))}
        onOpenSeason={onSeasonChanged}
        onSelectGroup={(group) => {
          setSelectedGroup(group);
          if (item.media_type === "tv") onSeasonChanged(group);
        }}
      />
      {synopsisOpen && <SynopsisDialog description={seasonMetadata.description} title={seasonMetadata.title} onClose={() => setSynopsisOpen(false)} />}
      {activityOpen && (
        <ActivityHistoryDialog
          error={eventsQuery.error?.message}
          events={visibleEvents}
          item={seasonMetadata}
          loading={eventsQuery.isLoading}
          preferences={preferences}
          onClose={() => setActivityOpen(false)}
        />
      )}
      {editingEntry && <TrackingEditDialog entry={editingEntry} initialFocus={editingFocus} preferences={preferences} onClose={closeTrackingEditor} onDeleted={handleDeleted} />}
      {creatingRecord && <TrackingEditDialog createNew entry={latest ?? seasonMetadata} parentEntryId={isSeasonDetail ? item.id : undefined} preferences={preferences} onClose={() => setCreatingRecord(false)} onDeleted={handleDeleted} onSaved={isSeasonDetail ? undefined : onEntryChanged} />}
    </section>
  );
}

function DetailStructureSection({
  error,
  fetching,
  item,
  loading,
  onOpenRelated,
  onOpenSeason,
  onSelectGroup,
  preferences,
  seasonDetail,
  seasonNumber,
  seasonTrackings,
  selectedGroup,
  structure
}: {
  error?: string;
  fetching: boolean;
  item: LibraryItem;
  loading: boolean;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  onOpenSeason: (season: string) => void;
  onSelectGroup: (group: string) => void;
  preferences: UserPreferences;
  seasonDetail: boolean;
  seasonNumber: number | null;
  seasonTrackings: LibraryItem[];
  selectedGroup: string;
  structure?: MediaStructure;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [visibleCount, setVisibleCount] = useState(24);
  const [selectedEpisode, setSelectedEpisode] = useState<StructureItem | null>(null);
  const episodeWatchesQuery = useQuery({
    queryKey: ["episode-watches", item.media_id, seasonNumber],
    queryFn: () => listEpisodeWatches(item.id, seasonNumber!),
    enabled: seasonDetail && seasonNumber !== null
  });
  useEffect(() => setVisibleCount(24), [selectedGroup, structure?.items.length]);
  useEffect(() => setSelectedEpisode(null), [seasonNumber]);

  if (loading && !structure) {
    return <section className="detailStructureSection"><Notice state="loading">작품 구성을 불러오는 중입니다</Notice></section>;
  }
  if (error && !structure) {
    return <section className="detailStructureSection"><Notice state="error">{error}</Notice></section>;
  }
  if (!structure || (!structure.groups.length && !structure.items.length && !structure.related.length)) {
    return null;
  }

  if (structure.kind === "episodes" && !seasonDetail) {
    const seasons = structure.groups.filter((group) => (group.number ?? 0) > 0);
    return (
      <section className="detailStructureSection structure-seasons">
        {!!seasons.length && (
          <div className="structureBlock">
            <DragScrollRail className="relatedMediaRail" heading={<h2>TV 시즌</h2>} headingClassName="structureHeading" itemCount={seasons.length} label="TV 시즌">
              {seasons.map((group) => {
                const tracking = seasonTrackings
                  .filter((entry) => entry.season_number === group.number)
                  .sort((a, b) => b.playthrough - a.playthrough || dateTime(b.updated_at) - dateTime(a.updated_at))[0];
                return (
                  <button className="relatedMediaCard" key={group.id} onClick={() => onOpenSeason(group.id)} type="button">
                    <span>{group.poster_url || item.poster_url ? <img alt="" loading="lazy" src={group.poster_url || item.poster_url} /> : <span className="posterPlaceholder">TV</span>}</span>
                    <strong>{group.title}</strong>
                    <em>{tracking ? getSeasonTrackingSummary(tracking) : group.item_count !== null ? `${group.item_count}개 에피소드` : "기록 없음"}</em>
                  </button>
                );
              })}
            </DragScrollRail>
          </div>
        )}
        {error && <Notice state="error">{error}</Notice>}
        {!!structure.related.length && (
          <RelatedMediaRail preferences={preferences} related={structure.related} provider={structure.provider} onOpenRelated={onOpenRelated} />
        )}
      </section>
    );
  }

  const itemLabel = structure.kind === "episodes" ? "에피소드" : structure.kind === "editions" ? "판본" : "작품 구성";
  const visibleItems = structure.items.slice(0, visibleCount);
  return (
    <>
    <section className={`detailStructureSection structure-${structure.kind}`}>
      {(!!structure.groups.length || !!structure.items.length) && (
        <div className="structureBlock">
          <div className="structureHeading">
            <h2>{itemLabel}{fetching && <FontAwesomeIcon className="structureLoadingIcon" icon={faCircleNotch} spin />}</h2>
            {!!structure.groups.length && (
              <select aria-label="시즌 선택" onChange={(event) => onSelectGroup(event.target.value)} value={selectedGroup}>
                {structure.groups.map((group) => <option key={group.id} value={group.id}>{group.title}{group.item_count !== null ? ` · ${group.item_count}` : ""}</option>)}
              </select>
            )}
          </div>
          {!!visibleItems.length && <div className="structureItemList">
            {visibleItems.map((structureItem) => {
              const watches = structureItem.number === null
                ? []
                : (episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === structureItem.number);
              const lastWatch = watches[0];
              return (
                <article className="structureItem" key={structureItem.id}>
                  {structureItem.image_url && <img alt="" loading="lazy" src={structureItem.image_url} />}
                  <span className="structureNumber">{structureItem.number ?? "-"}</span>
                  <div>
                    <strong>{structureItem.title}</strong>
                    <span>{[structureItem.subtitle, structureItem.release_date ? formatLooseDate(structureItem.release_date, preferences) : "", structureItem.duration_minutes ? `${structureItem.duration_minutes}분` : ""].filter(Boolean).join(" · ")}</span>
                    {structureItem.description && <p>{structureItem.description}</p>}
                    {lastWatch && (
                      <button className="episodeWatchSummary" onClick={() => setSelectedEpisode(structureItem)} type="button">
                        최근 {formatEpisodeWatchTime(lastWatch, preferences)}{watches.length > 1 ? ` · ${watches.length}회 시청` : " · 시청 완료"}
                      </button>
                    )}
                  </div>
                  <div className="structureItemActions">
                    {seasonDetail && structureItem.number !== null && (
                      <IconButton
                        className={`structureIconButton${watches.length ? " isTracked" : ""}`}
                        label={`${structureItem.title} 시청 기록`}
                        onClick={() => setSelectedEpisode(structureItem)}
                        title="시청 기록"
                      >
                        <FontAwesomeIcon icon={watches.length ? faEye : faPlus} />
                      </IconButton>
                    )}
                    {structureItem.external_url && <a aria-label={`${structureItem.title} 원본 열기`} className="structureIconButton" href={structureItem.external_url} rel="noreferrer" target="_blank" title="원본 열기"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
                  </div>
                </article>
              );
            })}
          </div>}
          {!visibleItems.length && <p className="structureEmpty">아직 공개된 항목이 없습니다</p>}
          {visibleCount < structure.items.length && <ActionButton className="structureMoreButton" onClick={() => setVisibleCount((count) => count + 24)} type="button">더 보기</ActionButton>}
        </div>
      )}
      {error && <Notice state="error">{error}</Notice>}
      {!!structure.related.length && (
        <RelatedMediaRail preferences={preferences} related={structure.related} provider={structure.provider} onOpenRelated={onOpenRelated} />
      )}
    </section>
    {selectedEpisode && seasonNumber !== null && (
      <EpisodeWatchDialog
        entryId={item.id}
        episode={selectedEpisode}
        error={episodeWatchesQuery.error?.message}
        loading={episodeWatchesQuery.isLoading}
        mediaId={item.media_id}
        preferences={preferences}
        seasonNumber={seasonNumber}
        watches={(episodeWatchesQuery.data ?? []).filter((watch) => watch.episode_number === selectedEpisode.number)}
        onClose={() => setSelectedEpisode(null)}
        onDeleted={(watchId) => {
          queryClient.setQueryData<EpisodeWatch[]>(["episode-watches", item.media_id, seasonNumber], (current) => current?.filter((watch) => watch.id !== watchId));
          showToast("에피소드 시청 기록을 삭제했습니다");
        }}
        onSaved={(watch) => {
          queryClient.setQueryData<EpisodeWatch[]>(["episode-watches", item.media_id, seasonNumber], (current) => {
            const next = [watch, ...(current ?? []).filter((item) => item.id !== watch.id)];
            return next.sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);
          });
          showToast("에피소드 시청 기록을 추가했습니다");
        }}
      />
    )}
    </>
  );
}

function EpisodeWatchDialog({
  entryId,
  episode,
  error,
  loading,
  mediaId,
  onClose,
  onDeleted,
  onSaved,
  preferences,
  seasonNumber,
  watches
}: {
  entryId: number;
  episode: StructureItem;
  error?: string;
  loading: boolean;
  mediaId: number;
  onClose: () => void;
  onDeleted: (watchId: number) => void;
  onSaved: (watch: EpisodeWatch) => void;
  preferences: UserPreferences;
  seasonNumber: number;
  watches: EpisodeWatch[];
}) {
  const queryClient = useQueryClient();
  const [watchedAt, setWatchedAt] = useState(() => dateTimeLocalValue(new Date()));
  const refreshTracking = () => {
    queryClient.invalidateQueries({ queryKey: ["library"] });
    queryClient.invalidateQueries({ queryKey: ["media-trackings", mediaId] });
    queryClient.invalidateQueries({ queryKey: ["media-events", mediaId] });
  };
  const createMutation = useMutation({
    mutationFn: (value: string) => createEpisodeWatch(entryId, seasonNumber, episode.number!, episode.id, new Date(value).toISOString()),
    onSuccess: (watch) => {
      onSaved(watch);
      setWatchedAt(dateTimeLocalValue(new Date()));
      refreshTracking();
    }
  });
  const deleteMutation = useMutation({
    mutationFn: (watchId: number) => deleteEpisodeWatch(watchId),
    onSuccess: (_, watchId) => {
      onDeleted(watchId);
      refreshTracking();
    }
  });
  const mutationError = createMutation.error?.message ?? deleteMutation.error?.message;
  const sortedWatches = [...watches].sort((a, b) => episodeWatchTimestamp(b) - episodeWatchTimestamp(a) || b.id - a.id);

  return (
    <DialogFrame className="episodeWatchDialog" title="에피소드 추적" onClose={onClose}>
      <div className="episodeWatchMediaSummary">
        {episode.image_url ? <img alt="" src={episode.image_url} /> : <span className="episodeWatchImagePlaceholder">E{episode.number}</span>}
        <div>
          <strong>{episode.title}</strong>
          <span>시즌 {seasonNumber} · 에피소드 {episode.number}</span>
          <em>시청 {watches.length}회</em>
        </div>
      </div>

      {loading && <Notice state="loading">시청 기록을 불러오는 중입니다</Notice>}
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !error && !sortedWatches.length && <p className="episodeWatchEmpty">시청 시각을 선택해 첫 기록을 추가해 보세요.</p>}
      {!!sortedWatches.length && (
        <section className="episodeWatchSection episodeWatchHistorySection">
        <div className="episodeWatchSectionHeading">
          <h3>시청 기록</h3>
          <span>{sortedWatches.length}회</span>
        </div>
        <ol className="episodeWatchHistoryList">
          {sortedWatches.map((watch) => (
              <li key={watch.id}>
                <div className="episodeWatchHistoryInfo">
                  <strong>{formatEpisodeWatchTime(watch, preferences)}</strong>
                  <span>{watch.playthrough > 1 ? `${watch.playthrough}회차 기록` : "첫 회차 기록"}</span>
                </div>
                <div className="episodeWatchHistoryActions">
                  <IconButton disabled={deleteMutation.isPending} label="시청 기록 삭제" onClick={() => deleteMutation.mutate(watch.id)} title="시청 기록 삭제"><FontAwesomeIcon icon={faTrashCan} /></IconButton>
                </div>
              </li>
          ))}
        </ol>
        </section>
      )}

      <form
        className="episodeWatchAddForm episodeWatchSection"
        onSubmit={(event) => {
          event.preventDefault();
          createMutation.mutate(watchedAt);
        }}
      >
        <div className="episodeWatchSectionHeading"><h3>새 시청 기록</h3></div>
        <div className="episodeWatchAddControls">
          <EpisodeWatchDateTimeFields preferences={preferences} value={watchedAt} onChange={setWatchedAt} />
          <ActionButton className="primaryButton" disabled={createMutation.isPending || !isCompleteWatchDateTime(watchedAt)} type="submit"><FontAwesomeIcon icon={faPlus} />기록 추가</ActionButton>
        </div>
      </form>
      {mutationError && <Notice state="error">{mutationError}</Notice>}
    </DialogFrame>
  );
}

function EpisodeWatchDateTimeFields({
  onChange,
  preferences,
  value
}: {
  onChange: (value: string) => void;
  preferences: UserPreferences;
  value: string;
}) {
  const [date = "", time = "00:00"] = value.split("T");
  const [hourText = "00", minute = "00"] = time.split(":");
  const hour24 = Number(hourText) || 0;
  const isTwelveHour = preferences.time_format === "12h";
  const period = hour24 >= 12 ? "pm" : "am";
  const displayHour = String(isTwelveHour ? (hour24 % 12 || 12) : hour24).padStart(2, "0");
  const setParts = (nextDate: string, nextHour: number, nextMinute: string) => {
    onChange(`${nextDate}T${String(nextHour).padStart(2, "0")}:${nextMinute}`);
  };
  const setDisplayHour = (nextHour: string) => {
    const numeric = Number(nextHour);
    const nextHour24 = isTwelveHour
      ? (numeric % 12) + (period === "pm" ? 12 : 0)
      : numeric;
    setParts(date, nextHour24, minute);
  };
  const setPeriod = (nextPeriod: string) => {
    const base = hour24 % 12;
    setParts(date, base + (nextPeriod === "pm" ? 12 : 0), minute);
  };
  const periodLabels = preferences.locale === "en-US"
    ? { am: "AM", pm: "PM" }
    : preferences.locale === "ja-JP"
      ? { am: "午前", pm: "午後" }
      : { am: "오전", pm: "오후" };

  return (
    <div className="episodeWatchDateTimeFields">
      <label className="episodeWatchDateField"><span>날짜</span><input required type="date" value={date} onChange={(event) => setParts(event.target.value, hour24, minute)} /></label>
      <label className="episodeWatchTimeField">
        <span>시각</span>
        <div>
          {isTwelveHour && <select aria-label="오전 또는 오후" value={period} onChange={(event) => setPeriod(event.target.value)}><option value="am">{periodLabels.am}</option><option value="pm">{periodLabels.pm}</option></select>}
          <select aria-label="시" value={displayHour} onChange={(event) => setDisplayHour(event.target.value)}>
            {Array.from({ length: isTwelveHour ? 12 : 24 }, (_, index) => {
              const hour = String(isTwelveHour ? index + 1 : index).padStart(2, "0");
              return <option key={hour} value={hour}>{hour}</option>;
            })}
          </select>
          <span>:</span>
          <select aria-label="분" value={minute} onChange={(event) => setParts(date, hour24, event.target.value)}>
            {Array.from({ length: 60 }, (_, index) => String(index).padStart(2, "0")).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>
      </label>
    </div>
  );
}

function isCompleteWatchDateTime(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) && !Number.isNaN(new Date(value).getTime());
}

function dateTimeLocalValue(date: Date) {
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function episodeWatchTimestamp(watch: EpisodeWatch) {
  return watch.watched_at_unknown || !watch.watched_at ? Number.NEGATIVE_INFINITY : dateTime(watch.watched_at);
}

function formatEpisodeWatchTime(watch: EpisodeWatch, preferences: UserPreferences) {
  return watch.watched_at_unknown || !watch.watched_at ? "날짜 미상" : formatActivityTime(watch.watched_at, preferences);
}

function RelatedMediaRail({
  onOpenRelated,
  preferences,
  provider,
  related
}: {
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
  provider: string;
  related: RelatedMedia[];
}) {
  return (
    <div className="structureBlock">
      <DragScrollRail className="relatedMediaRail" heading={<h2>추천 및 연관 작품</h2>} headingClassName="structureHeading" itemCount={related.length} label="추천 및 연관 작품">
        {related.map((item) => preferences.related_link_behavior === "external" ? (
          <a className="relatedMediaCard" href={item.external_url || undefined} key={`${item.media_type}:${item.id}`} rel="noreferrer" target="_blank">
            <span>{item.poster_url ? <img alt="" loading="lazy" src={item.poster_url} /> : <span className="posterPlaceholder">{getMediaTypeLabel(item.media_type).slice(0, 2)}</span>}</span>
            <strong>{item.title}</strong>
            <em>{[getRelationLabel(item.relation), item.release_year].filter(Boolean).join(" · ")}</em>
          </a>
        ) : (
          <button className="relatedMediaCard" key={`${item.media_type}:${item.id}`} onClick={() => onOpenRelated(item, provider)} type="button">
            <span>{item.poster_url ? <img alt="" loading="lazy" src={item.poster_url} /> : <span className="posterPlaceholder">{getMediaTypeLabel(item.media_type).slice(0, 2)}</span>}</span>
            <strong>{item.title}</strong>
            <em>{[getRelationLabel(item.relation), item.release_year].filter(Boolean).join(" · ")}</em>
          </button>
        ))}
      </DragScrollRail>
    </div>
  );
}

function hasGameTimeToBeat(metadata: MediaMetadata) {
  return [
    metadata.time_to_beat_hastily_hours,
    metadata.time_to_beat_normally_hours,
    metadata.time_to_beat_completely_hours
  ].some((value) => value !== null);
}

function GameTimeToBeatSection({ metadata }: { metadata: MediaMetadata }) {
  const metrics: Array<readonly [string, number | null]> = [
    ["메인 스토리", metadata.time_to_beat_hastily_hours],
    ["메인 + 부가", metadata.time_to_beat_normally_hours],
    ["100% 완료", metadata.time_to_beat_completely_hours]
  ];
  const availableMetrics = metrics.filter((metric): metric is readonly [string, number] => metric[1] !== null);
  if (!availableMetrics.length) return null;

  return (
    <section className="timeToBeatSection detailSection">
      <div className="detailSectionHeading">
        <h2>예상 플레이타임</h2>
        <span className="timeToBeatSource">
          IGDB{metadata.time_to_beat_count !== null ? ` · ${metadata.time_to_beat_count.toLocaleString("ko-KR")}개 기록` : ""}
        </span>
      </div>
      <div className={`timeToBeatGrid metricCount${availableMetrics.length}`}>
        {availableMetrics.map(([label, hours]) => (
          <article className="timeToBeatCard" key={label}>
            <span>{label}</span>
            <p><strong>{formatHourValue(hours)}</strong><small>시간</small></p>
          </article>
        ))}
      </div>
    </section>
  );
}

function ActivityHistoryDialog({
  error,
  events,
  item,
  loading,
  preferences,
  onClose
}: {
  error?: string;
  events: TrackingEvent[];
  item: LibraryItem;
  loading: boolean;
  preferences: UserPreferences;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const deleteMutation = useMutation({
    mutationFn: (eventId: number) => deleteTrackingEvent(eventId),
    onSuccess: (_, eventId) => {
      queryClient.setQueryData<TrackingEvent[]>(["media-events", item.media_id], (current) => current?.filter((event) => event.id !== eventId));
    }
  });
  return (
    <DialogFrame className="activityHistoryDialog" title="활동 히스토리" onClose={onClose}>
      {loading && <Notice state="loading">활동을 불러오는 중입니다</Notice>}
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !error && !events.length && <Notice>아직 기록된 활동이 없습니다</Notice>}
      {!!events.length && (
        <ol className="activityHistoryList">
          {events.map((event) => (
            <li key={event.id}>
              <div>
                <strong>{activityEventText(event, item)}</strong>
                <span>{item.media_type !== "game" && item.media_type !== "boardgame" && event.playthrough > 1 ? `${event.playthrough}회차 · ` : ""}{formatActivityTime(event.occurred_at, preferences)}</span>
              </div>
              <IconButton
                disabled={deleteMutation.isPending}
                label={`${activityEventText(event, item)} 삭제`}
                onClick={() => deleteMutation.mutate(event.id)}
              >
                <FontAwesomeIcon icon={faTrashCan} />
              </IconButton>
            </li>
          ))}
        </ol>
      )}
      {deleteMutation.error && <Notice state="error">{deleteMutation.error.message}</Notice>}
    </DialogFrame>
  );
}

function activityEventText(event: TrackingEvent, item: LibraryItem) {
  const from = event.payload.from;
  const to = event.payload.to;
  if (event.kind === "created") return "기록을 추가했어요";
  if (event.kind === "score_changed") {
    if (to === null || to === "") return "별점을 삭제했어요";
    if (from === null || from === "") return `별점 ${to}점을 추가했어요`;
    return `별점을 ${from}점에서 ${to}점으로 변경했어요`;
  }
  if (event.kind === "progress_changed") {
    const unit = getProgressUnit(item);
    if (item.media_type === "tv" || item.media_type === "anime") return `에피소드 ${to}까지 봤어요`;
    if (item.media_type === "manga" || item.media_type === "comic") return `${unit} ${to}까지 읽었어요`;
    if (item.media_type === "book") return `${to}페이지까지 읽었어요`;
    if (item.media_type === "game") return `플레이 시간을 ${to}시간으로 변경했어요`;
    return `진행량을 ${to}${unit}로 변경했어요`;
  }
  if (event.kind === "status_changed") return `상태를 ${getStatusLabel(String(to))} 상태로 변경했어요`;
  if (event.kind === "total_changed") return to === null ? "전체 진행량을 제거했어요" : `전체 진행량을 ${to}로 변경했어요`;
  if (event.kind === "started_on_changed") return to ? `시작 날짜를 ${to}로 변경했어요` : "시작 날짜를 삭제했어요";
  if (event.kind === "finished_on_changed") return to ? `종료 날짜를 ${to}로 변경했어요` : "종료 날짜를 삭제했어요";
  if (event.kind === "notes_changed") return to ? "노트를 수정했어요" : "노트를 삭제했어요";
  if (event.kind === "repeats_changed") return `회차 정보를 ${to}로 변경했어요`;
  if (event.kind.endsWith("_unknown_changed")) return "날짜의 미상 여부를 변경했어요";
  return "기록 정보를 변경했어요";
}

function formatActivityTime(value: string, preferences: UserPreferences) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = formatDate(value, preferences);
  const timePart = new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
  return `${datePart} ${timePart}`;
}

function StatusControls({ entry, onEdit }: { entry: LibraryItem; onEdit: () => void }) {
  const label = entry.media_type === "game" || entry.media_type === "boardgame"
    ? "최근 플레이 기록 수정"
    : entry.media_type === "book"
      ? "최근 독서 기록 수정"
      : "최근 시청 기록 수정";
  return (
    <button aria-label={label} className={`heroStatus status-${entry.status}`} onClick={onEdit} type="button">
      {getStatusLabel(entry.status)}<FontAwesomeIcon icon={faPenToSquare} />
    </button>
  );
}

function SynopsisDialog({ title, description, onClose }: { title: string; description: string; onClose: () => void }) {
  return (
    <DialogFrame className="synopsisDialog" title={title} onClose={onClose}><p>{description}</p></DialogFrame>
  );
}

function CharacterSection({ characters }: { characters: CharacterCredit[] }) {
  return (
    <section className="charactersSection detailSection">
      <DragScrollRail actions={<span className="sectionCount">{characters.length}명</span>} className="characterRail" heading={<h2>캐릭터</h2>} headingClassName="detailSectionHeading" itemCount={characters.length} label="캐릭터">
        {characters.map((character) => (
          <article className="characterItem" key={`${character.name}:${character.voice_actor_name}`}>
            <Avatar imageUrl={character.image_url} label={character.name} />
            <div>
              <strong>{character.name}</strong>
              <span>{characterRoleLabels[character.role] ?? character.role}</span>
              {character.voice_actor_name && <em>VA: {character.voice_actor_name}</em>}
            </div>
          </article>
        ))}
      </DragScrollRail>
    </section>
  );
}

function HeroScoreSummary({
  item,
  onPersonalScoreClick,
  personalScore
}: {
  item: LibraryItem;
  onPersonalScoreClick?: () => void;
  personalScore: number | null;
}) {
  const communityScore = normalizeCommunityScore(item.average_score);
  const source = providerNames[item.provider] ?? item.provider;
  return (
    <div aria-label="점수 및 기록" className="heroScores">
      <span className="heroScoreCard">
        <em>{source} 평점</em>
        <span className="heroScoreValue"><FontAwesomeIcon icon={faStar} /><strong>{communityScore === null ? "-" : communityScore.toFixed(1)}</strong><small>/ 10</small></span>
      </span>
      {onPersonalScoreClick ? (
        <button className="heroScoreCard personal" onClick={onPersonalScoreClick} type="button">
          <em>내 평점</em>
          <span className="heroScoreValue"><FontAwesomeIcon icon={faStar} /><strong>{personalScore === null ? "-" : personalScore.toFixed(1)}</strong><small>/ 10</small></span>
        </button>
      ) : (
        <span className="heroScoreCard personal">
          <em>내 평점</em>
          <span className="heroScoreValue"><FontAwesomeIcon icon={faStar} /><strong>{personalScore === null ? "-" : personalScore.toFixed(1)}</strong><small>/ 10</small></span>
        </span>
      )}
    </div>
  );
}

function Avatar({ imageUrl, label }: { imageUrl: string; label: string }) {
  return (
    <span className="characterImage">
      {imageUrl ? <img alt="" loading="lazy" src={imageUrl} /> : <span>{label.slice(0, 1)}</span>}
    </span>
  );
}

function getMediaCounts(library: LibraryItem[]) {
  return mediaTypes.reduce<Record<string, number>>((counts, type) => {
    counts[type.value] = library.filter((item) => item.media_type === type.value).length;
    return counts;
  }, {});
}

function getHomeSectionItems(library: LibraryItem[], section: HomeSectionPreference) {
  const byUpdated = (items: LibraryItem[]) => [...items].sort((a, b) => dateTime(b.updated_at) - dateTime(a.updated_at));
  if (section.key === "in_progress" || section.key === "planned" || section.key === "completed") {
    return byUpdated(library.filter((item) => item.status === section.key));
  }
  if (section.key === "recent") {
    return byUpdated(library);
  }
  if (section.key === "highly_rated") {
    return [...library].filter((item) => item.score !== null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || dateTime(b.updated_at) - dateTime(a.updated_at));
  }
  return byUpdated(library.filter((item) => item.media_type === section.key));
}

function getHomeSectionLabel(key: HomeSectionKey) {
  return homeSectionOptions.find((option) => option.key === key)?.label ?? key;
}

function getLatestEntriesByMedia(entries: LibraryItem[]) {
  const latestByMedia = new Map<number, LibraryItem>();
  entries.forEach((entry) => {
    const current = latestByMedia.get(entry.media_id);
    const isLaterTracking = !current
      || entry.playthrough > current.playthrough
      || (entry.playthrough === current.playthrough && (
        dateTime(entry.updated_at) > dateTime(current.updated_at)
        || (entry.updated_at === current.updated_at && entry.id > current.id)
      ));
    if (isLaterTracking) {
      latestByMedia.set(entry.media_id, entry);
    }
  });
  return [...latestByMedia.values()];
}

function getTrackingNumbers(entries: LibraryItem[]) {
  const numbers = new Map<number, number>();
  entries.forEach((entry) => numbers.set(entry.id, entry.playthrough || entry.repeats || 1));
  return numbers;
}

function mergeMediaMetadata(base?: Partial<MediaMetadata>, detail?: Partial<MediaMetadata>): MediaMetadata {
  const merged = { ...emptyMediaMetadata, ...(base ?? {}) };
  if (!detail) return merged;
  const textKeys: Array<keyof MediaMetadata> = [
    "description", "backdrop_url", "media_format", "media_status", "source", "season", "release_date", "end_date", "language", "isbn", "progress_unit"
  ];
  const listKeys: Array<keyof MediaMetadata> = ["genres", "studios", "characters", "creators", "publishers", "platforms"];
  textKeys.forEach((key) => {
    if (detail[key]) (merged[key] as MediaMetadata[typeof key]) = detail[key] as MediaMetadata[typeof key];
  });
  listKeys.forEach((key) => {
    const value = detail[key];
    if (Array.isArray(value) && value.length) (merged[key] as unknown[]) = value;
  });
  const numberKeys: Array<keyof MediaMetadata> = [
    "average_score", "duration_minutes", "season_year", "episode_count", "chapter_count", "volume_count", "page_count",
    "time_to_beat_hastily_hours", "time_to_beat_normally_hours", "time_to_beat_completely_hours", "time_to_beat_count"
  ];
  numberKeys.forEach((key) => {
    if (detail[key] !== null && detail[key] !== undefined) (merged[key] as number | null) = detail[key] as number;
  });
  return merged;
}

function getCatalogDetailRows(result: SearchResult, metadata: MediaMetadata) {
  return getDetailRows({ ...metadata, media_type: result.media_type, release_year: result.year, total: result.total });
}

function getMediaTypeLabel(mediaType: string) {
  return mediaTypeLabels[mediaType as MediaType] ?? mediaType;
}

function getStatusLabel(status: string) {
  return statusLabels[status as TrackingStatus] ?? status;
}

function getStatusIcon(status: string) {
  return {
    planned: faBookmark,
    in_progress: faPlay,
    completed: faCheck,
    paused: faPause,
    dropped: faXmark
  }[status] ?? faCircleQuestion;
}

function getPosterDate(item: LibraryItem, preferences: UserPreferences) {
  if (item.status === "completed") {
    return item.finished_on_unknown ? "" : formatDate(item.finished_on ?? item.updated_at, preferences);
  }
  if (item.status === "in_progress") {
    return item.started_on_unknown ? "" : formatDate(item.started_on ?? item.updated_at, preferences);
  }
  if (item.started_on_unknown || item.finished_on_unknown) {
    return "";
  }
  return formatDate(item.started_on ?? item.created_at, preferences);
}

function isRefreshableProvider(provider: string) {
  return ["anilist", "tmdb", "open-library", "igdb"].includes(provider);
}

function getRelationLabel(relation: string) {
  const labels: Record<string, string> = {
    ADAPTATION: "각색",
    ALTERNATIVE: "대체 버전",
    CHARACTER: "캐릭터",
    COMPILATION: "합본",
    CONTAINS: "수록",
    FRANCHISE: "프랜차이즈",
    OTHER: "연관 작품",
    PARENT: "상위 작품",
    PREQUEL: "이전 작품",
    SEQUEL: "후속 작품",
    SIDE_STORY: "외전",
    SOURCE: "원작",
    SPIN_OFF: "스핀오프",
    SUMMARY: "요약판"
  };
  return labels[relation] ?? relation.replace(/_/g, " ");
}

function relatedToSearchResult(related: RelatedMedia, provider: string): SearchResult {
  return {
    provider_key: provider,
    provider_name: providerNames[provider] ?? provider,
    provider_id: related.id,
    media_type: related.media_type as MediaType,
    title: related.title,
    subtitle: related.subtitle,
    year: related.release_year,
    poster_url: related.poster_url,
    external_url: related.external_url,
    total: null,
    raw: {},
    metadata: emptyMediaMetadata
  };
}

function getProgressUnit(item: Pick<LibraryItem, "media_type" | "progress_unit">) {
  const fallbackUnits: Record<string, LibraryItem["progress_unit"]> = {
    movie: "item",
    tv: "episode",
    anime: "episode",
    manga: "chapter",
    game: "hour",
    book: "page",
    comic: "issue",
    boardgame: "play"
  };
  const unit = item.progress_unit || fallbackUnits[item.media_type] || "item";
  const labels: Record<LibraryItem["progress_unit"], string> = {
    item: "회",
    episode: "에피소드",
    chapter: "챕터",
    issue: "권",
    hour: "시간",
    page: "페이지",
    play: "회"
  };
  return labels[unit];
}

function getProgressText(item: LibraryItem) {
  const unit = getProgressUnit(item);
  if (item.media_type === "game" && item.total === null) {
    return formatHours(item.progress);
  }
  if (item.total !== null) {
    return `${unit} ${item.progress} / ${item.total}`;
  }
  return `${unit} ${item.progress}`;
}

function getRecordProgressText(item: LibraryItem) {
  const unit = getProgressUnit(item);
  if (item.total !== null) {
    return `${unit} ${item.progress} / ${item.total}`;
  }
  return `${unit} ${item.progress}`;
}

function getSeasonTrackingSummary(item: LibraryItem) {
  const status = getStatusLabel(item.status);
  if (item.status === "planned" || item.status === "completed" || item.progress <= 0) {
    return status;
  }
  return `${status} · ${getRecordProgressText(item)}`;
}

function getPosterSummaryText(item: LibraryItem, trackingNumber?: number) {
  const trackingPrefix = item.media_type !== "game" && item.media_type !== "boardgame" && trackingNumber && trackingNumber > 1
    ? `${trackingNumber}회차 · `
    : "";
  if (item.status === "completed") {
    const completedPlaytime = item.media_type === "game" && item.progress > 0 ? ` · ${formatHours(item.progress)}` : "";
    return `${trackingPrefix}${statusLabels.completed}${completedPlaytime}${item.score !== null ? ` · ${item.score}점` : ""}`;
  }
  return `${trackingPrefix}${getShortProgress(item)}`;
}

function getRecordSectionLabel(mediaType: string) {
  if (mediaType === "book") return "독서 기록";
  if (mediaType === "game" || mediaType === "boardgame") return "플레이 기록";
  return "시청 기록";
}

function getShortProgress(item: LibraryItem) {
  if (item.status === "planned" && item.progress === 0) {
    return statusLabels.planned;
  }
  if (item.status === "completed") {
    return "완료";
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

function formatHourValue(hours: number) {
  return Number.isInteger(hours) ? hours.toFixed(0) : hours.toFixed(1);
}

function formatHours(hours: number) {
  return `${formatHourValue(hours)}시간`;
}

function normalizeCommunityScore(score: number | null) {
  if (score === null) return null;
  return score > 10 ? score / 10 : score;
}

function formatAverageScore(score: number | null) {
  const normalized = normalizeCommunityScore(score);
  return normalized === null ? "" : `${normalized.toFixed(1)} / 10`;
}

function getDetailRows(
  item: MediaMetadata & {
    media_type: string;
    release_year: number | null;
    total: number | null;
    progress?: number;
    season_number?: number | null;
    season_title?: string;
  },
  { includeAverageScore = true }: { includeAverageScore?: boolean } = {}
): Array<[string, string]> {
  const common: Array<[string, string]> = [["타입", getMediaTypeLabel(item.media_type)]];
  let rows: Array<[string, string]> = [];

  if (item.media_type === "book") {
    rows = [
      ["저자", item.creators.join(", ")],
      ["출판사", item.publishers.join(", ")],
      ["출간일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["페이지", item.page_count !== null ? `${item.page_count}` : item.total !== null ? `${item.total}` : ""],
      ["ISBN", item.isbn],
      ["언어", item.language],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format]
    ];
  } else if (item.media_type === "game") {
    rows = [
      ["출시일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["플랫폼", item.platforms.join(", ")],
      ["개발사", item.studios.join(", ")],
      ["배급사", item.publishers.join(", ")],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score) : ""]
    ];
  } else if (item.media_type === "movie") {
    rows = [
      ["개봉일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["감독", item.creators.join(", ")],
      ["상태", mediaStatusLabels[item.media_status] ?? item.media_status],
      ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""],
      ["제작사", item.studios.join(", ")],
      ["언어", item.language],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score) : ""]
    ];
  } else {
    rows = [
      ["방영 시작일", item.release_date || (item.release_year ? `${item.release_year}` : "")],
      ["방영 종료일", item.end_date],
      ["시즌", item.season_title || (item.season_year ? `${item.season_year} ${getSeasonLabel(item.season)}`.trim() : getSeasonLabel(item.season))],
      ["방영 상태", mediaStatusLabels[item.media_status] ?? item.media_status],
      ["형식", mediaFormatLabels[item.media_format] ?? item.media_format],
      ["원작", sourceLabels[item.source] ?? item.source],
      ["에피소드", item.episode_count !== null ? `${item.episode_count}` : item.media_type === "tv" || item.media_type === "anime" ? item.total !== null ? `${item.total}` : "" : ""],
      ["챕터", item.chapter_count !== null ? `${item.chapter_count}` : ""],
      ["권", item.volume_count !== null ? `${item.volume_count}` : ""],
      ["러닝 타임", item.duration_minutes ? `${item.duration_minutes}분` : ""],
      ["제작사", item.studios.join(", ")],
      ["제작자", item.creators.join(", ")],
      ["언어", item.language],
      ["평균 점수", includeAverageScore ? formatAverageScore(item.average_score) : ""]
    ];
  }

  rows = [...common, ...rows];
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

function formatDate(value: string | null, preferences: UserPreferences) {
  if (!value) {
    return "";
  }
  const date = calendarDate(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  if (preferences.date_format === "yyyy.mm.dd") {
    return `${year}.${month}.${day}`;
  }
  if (preferences.date_format === "dd/mm/yyyy") {
    return `${day}/${month}/${year}`;
  }
  if (preferences.date_format === "mm/dd/yyyy") {
    return `${month}/${day}/${year}`;
  }
  return `${year}-${month}-${day}`;
}

function formatDateRange(
  startedOn: string | null,
  finishedOn: string | null,
  preferences: UserPreferences,
  startedUnknown = false,
  finishedUnknown = false
) {
  const started = startedUnknown ? "시작일 미상" : formatDate(startedOn, preferences);
  const finished = finishedUnknown ? "종료일 미상" : formatDate(finishedOn, preferences);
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

function formatLooseDate(value: string, preferences: UserPreferences) {
  const parsed = calendarDate(value);
  return Number.isNaN(parsed.getTime()) ? value : formatDate(value, preferences);
}

function calendarDate(value: string) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  }
  return new Date(value);
}

function getProviderHealthLabel(status: Provider["last_health_status"]) {
  return {
    healthy: "정상",
    unhealthy: "오류",
    disabled: "비활성",
    unknown: "미확인"
  }[status];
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
    if (b.playthrough !== a.playthrough) {
      return b.playthrough - a.playthrough;
    }
    return dateTime(b.updated_at) - dateTime(a.updated_at)
      || dateTime(b.created_at) - dateTime(a.created_at)
      || b.id - a.id;
  });
}

export default App;
