import {
  faBars,
  faCalendarDays,
  faChartSimple,
  faClockRotateLeft,
  faCompass,
  faGear,
  faHouse,
  faListUl,
  faMagnifyingGlass,
  faXmark
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { SidebarProfile } from "./AppChrome";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { mediaTypes } from "../../lib/mediaDefinitions";
import type { Screen } from "../../app/routing";
import type { MediaType } from "../../types/media";
import { IconButton } from "../ui";
import { acquireBodyScrollLock, overlayFocusableElements, trapOverlayTab } from "../../lib/overlay";

type MobileChromeProps = {
  activeMediaType: MediaType | "";
  avatar: string;
  counts: Record<string, number>;
  initialQuery: string;
  screen: Screen;
  username: string;
  onNavigate: (screen: Screen) => void;
  onSearch: (query: string, mediaType: MediaType | "") => void;
};

export function MobileChrome({
  activeMediaType,
  avatar,
  counts,
  initialQuery,
  onNavigate,
  onSearch,
  screen,
  username
}: MobileChromeProps) {
  const [navigationMounted, setNavigationMounted] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [searchMounted, setSearchMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [mediaType, setMediaType] = useState<MediaType | "">(activeMediaType);
  const navigationCloseTimer = useRef<number | null>(null);
  const searchCloseTimer = useRef<number | null>(null);
  const navigationPanelRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navigationReturnFocusRef = useRef<HTMLElement | null>(null);
  const searchReturnFocusRef = useRef<HTMLElement | null>(null);

  const clearNavigationCloseTimer = useCallback(() => {
    if (navigationCloseTimer.current === null) return;
    window.clearTimeout(navigationCloseTimer.current);
    navigationCloseTimer.current = null;
  }, []);

  const openNavigation = useCallback(() => {
    clearNavigationCloseTimer();
    if (navigationMounted) {
      setNavigationOpen(true);
      return;
    }
    navigationReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setNavigationMounted(true);
  }, [clearNavigationCloseTimer, navigationMounted]);

  const closeNavigation = useCallback(() => {
    if (!navigationMounted) return;
    clearNavigationCloseTimer();
    setNavigationOpen(false);
    navigationCloseTimer.current = window.setTimeout(() => {
      setNavigationMounted(false);
      navigationCloseTimer.current = null;
    }, 380);
  }, [clearNavigationCloseTimer, navigationMounted]);

  const clearSearchCloseTimer = useCallback(() => {
    if (searchCloseTimer.current === null) return;
    window.clearTimeout(searchCloseTimer.current);
    searchCloseTimer.current = null;
  }, []);

  const openSearch = useCallback(() => {
    clearSearchCloseTimer();
    if (searchMounted) {
      setSearchOpen(true);
      return;
    }
    searchReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearchMounted(true);
  }, [clearSearchCloseTimer, searchMounted]);

  const closeSearch = useCallback(() => {
    if (!searchMounted) return;
    clearSearchCloseTimer();
    setSearchOpen(false);
    searchCloseTimer.current = window.setTimeout(() => {
      setSearchMounted(false);
      searchCloseTimer.current = null;
    }, 380);
  }, [clearSearchCloseTimer, searchMounted]);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    setMediaType(activeMediaType);
  }, [activeMediaType]);

  useEffect(() => {
    if (!navigationMounted && !searchMounted) return;
    return acquireBodyScrollLock();
  }, [navigationMounted, searchMounted]);

  useEffect(() => {
    if (!navigationMounted) return;
    const frame = window.requestAnimationFrame(() => {
      setNavigationOpen(true);
      const panel = navigationPanelRef.current;
      const target = panel ? overlayFocusableElements(panel)[0] ?? panel : null;
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [navigationMounted]);

  useEffect(() => {
    if (!searchMounted) return;
    const frame = window.requestAnimationFrame(() => {
      setSearchOpen(true);
      searchInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [searchMounted]);

  useEffect(() => {
    if (navigationMounted) return;
    const target = navigationReturnFocusRef.current;
    navigationReturnFocusRef.current = null;
    if (!target?.isConnected) return;
    const frame = window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [navigationMounted]);

  useEffect(() => {
    if (searchMounted) return;
    const target = searchReturnFocusRef.current;
    searchReturnFocusRef.current = null;
    if (!target?.isConnected) return;
    const frame = window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [searchMounted]);

  useEffect(() => () => {
    clearNavigationCloseTimer();
    clearSearchCloseTimer();
  }, [clearNavigationCloseTimer, clearSearchCloseTimer]);

  useEffect(() => {
    if (!navigationMounted && !searchMounted) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      closeNavigation();
      closeSearch();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [closeNavigation, closeSearch, navigationMounted, searchMounted]);

  const navigate = (next: Screen) => {
    closeNavigation();
    closeSearch();
    onNavigate(next);
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    closeSearch();
    onSearch(trimmed, mediaType);
  };

  return (
    <div className="mobileChrome">
      <header className="mobileTopBar">
        <div className="mobileTopBarInner">
          <IconButton
            aria-controls="mobile-navigation-drawer"
            aria-expanded={navigationOpen}
            className="mobileMenuButton"
            label={navigationOpen ? "메뉴 닫기" : "메뉴 열기"}
            onClick={() => {
              searchReturnFocusRef.current = null;
              closeSearch();
              if (navigationOpen) closeNavigation();
              else openNavigation();
            }}
          >
            <FontAwesomeIcon icon={faBars} />
          </IconButton>
          <button className="mobileBrand" onClick={() => navigate({ kind: "home" })} type="button">Plot</button>
          <IconButton
            aria-controls="mobile-search-panel"
            aria-expanded={searchOpen}
            className="mobileTopSearch"
            label="작품 검색 열기"
            onClick={() => {
              navigationReturnFocusRef.current = null;
              closeNavigation();
              openSearch();
            }}
          >
            <FontAwesomeIcon icon={faMagnifyingGlass} />
          </IconButton>
          <SidebarProfile avatar={avatar} username={username} />
        </div>
      </header>

      {searchMounted && (
        <>
          <button
            aria-hidden={!searchOpen}
            aria-label="검색 닫기"
            className={`mobileSearchScrim${searchOpen ? " isOpen" : ""}`}
            onClick={closeSearch}
            tabIndex={-1}
            type="button"
          />
          <section
            aria-hidden={!searchOpen}
            aria-label="작품 검색"
            aria-modal="true"
            className={`mobileSearchPanel${searchOpen ? " isOpen" : ""}`}
            id="mobile-search-panel"
            role="dialog"
            tabIndex={-1}
            onKeyDown={(event) => trapOverlayTab(event.currentTarget, event)}
            onTransitionEnd={(event) => {
              if (!searchOpen && event.currentTarget === event.target && event.propertyName === "transform") {
                clearSearchCloseTimer();
                setSearchMounted(false);
              }
            }}
          >
            <form className="mobileSearchPanelForm" role="search" onSubmit={submitSearch}>
              <label className="mobileSearchHeaderInput">
                <span className="srOnly">작품 검색</span>
                <FontAwesomeIcon icon={faMagnifyingGlass} />
                <input
                  autoFocus
                  inputMode="search"
                  placeholder="검색"
                  ref={searchInputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            </form>
            <div aria-label="검색 분야" className="mobileSearchScopeRail" role="group">
              <button aria-pressed={mediaType === ""} onClick={() => setMediaType("")} type="button">전체</button>
              {mediaTypes.map((type) => (
                <button
                  aria-pressed={mediaType === type.value}
                  key={type.value}
                  onClick={() => setMediaType(type.value)}
                  type="button"
                >
                  {type.label}
                </button>
              ))}
            </div>
          </section>
        </>
      )}

      {navigationMounted && (
        <>
          <button
            aria-hidden={!navigationOpen}
            aria-label="메뉴 닫기"
            className={`mobileChromeScrim${navigationOpen ? " isOpen" : ""}`}
            onClick={closeNavigation}
            tabIndex={-1}
            type="button"
          />
          <aside
            aria-hidden={!navigationOpen}
            aria-label="탐색 메뉴"
            className={`mobileNavigationDrawer${navigationOpen ? " isOpen" : ""}`}
            id="mobile-navigation-drawer"
            ref={navigationPanelRef}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            onKeyDown={(event) => trapOverlayTab(event.currentTarget, event)}
            onTransitionEnd={(event) => {
              if (!navigationOpen && event.currentTarget === event.target && event.propertyName === "transform") {
                clearNavigationCloseTimer();
                setNavigationMounted(false);
              }
            }}
          >
            <header className="mobileNavigationHeader">
              <strong>Plot</strong>
              <IconButton className="mobileNavigationClose" label="메뉴 닫기" onClick={closeNavigation}>
                <FontAwesomeIcon icon={faXmark} />
              </IconButton>
            </header>
            <nav aria-label="라이브러리 분류" className="mobileLibraryNavigation">
              <div className="mobileLibraryNavigationPrimary">
                <button aria-current={screen.kind === "home" ? "page" : undefined} onClick={() => navigate({ kind: "home" })} type="button">
                  <FontAwesomeIcon icon={faHouse} />
                  <span>홈</span>
                </button>
                <button aria-current={screen.kind === "discover" ? "page" : undefined} onClick={() => navigate({ kind: "discover", mediaType: "movie" })} type="button">
                  <FontAwesomeIcon icon={faCompass} />
                  <span>둘러보기</span>
                </button>
              </div>
              {mediaTypes.map((type) => (
                <div className="mobileLibraryNavigationGroup" key={type.value}>
                  <button
                    aria-current={
                      (screen.kind === "category" || screen.kind === "detail") && screen.mediaType === type.value
                        ? "page"
                        : undefined
                    }
                    onClick={() => navigate({ kind: "category", mediaType: type.value })}
                    type="button"
                  >
                    <FontAwesomeIcon icon={type.icon} />
                    <span>{type.label}</span>
                    <strong>{counts[type.value] ?? 0}</strong>
                  </button>
                  {type.value === "tv" && (
                    <button
                      aria-current={screen.kind === "tv-series" ? "page" : undefined}
                      className="mobileLibraryNavigationSubItem"
                      onClick={() => navigate({ kind: "tv-series" })}
                      type="button"
                    >
                      <span aria-hidden="true" className="mobileLibraryBranch" />
                      <span>TV 시리즈</span>
                      <strong>{counts.tv ?? 0}</strong>
                    </button>
                  )}
                </div>
              ))}
            </nav>
            <nav aria-label="기타 화면" className="mobileUtilityNavigation">
              <button aria-current={screen.kind === "lists" ? "page" : undefined} onClick={() => navigate({ kind: "lists" })} type="button">
                <FontAwesomeIcon icon={faListUl} />
                <span>리스트</span>
              </button>
              <button aria-current={screen.kind === "calendar" ? "page" : undefined} onClick={() => navigate({ kind: "calendar" })} type="button">
                <FontAwesomeIcon icon={faCalendarDays} />
                <span>캘린더</span>
              </button>
              <button aria-current={screen.kind === "timeline" ? "page" : undefined} onClick={() => navigate({ kind: "timeline" })} type="button">
                <FontAwesomeIcon icon={faClockRotateLeft} />
                <span>타임라인</span>
              </button>
              <button aria-current={screen.kind === "stats" ? "page" : undefined} onClick={() => navigate({ kind: "stats" })} type="button">
                <FontAwesomeIcon icon={faChartSimple} />
                <span>통계</span>
              </button>
              <button aria-current={screen.kind === "settings" ? "page" : undefined} onClick={() => navigate({ kind: "settings", tab: "account" })} type="button">
                <FontAwesomeIcon icon={faGear} />
                <span>설정</span>
              </button>
            </nav>
          </aside>
        </>
      )}
    </div>
  );
}
