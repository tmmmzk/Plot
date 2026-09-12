import {
  faArrowLeft,
  faBars,
  faCalendarDays,
  faChartSimple,
  faGear,
  faHouse,
  faListUl,
  faMagnifyingGlass
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { SidebarProfile } from "./AppChrome";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { mediaTypes } from "../../lib/media";
import type { Screen } from "../../app/routing";
import type { MediaType } from "../../types";
import { IconButton } from "../ui";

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
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [mediaType, setMediaType] = useState<MediaType | "">(activeMediaType);
  const navigationCloseTimer = useRef<number | null>(null);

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

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    setMediaType(activeMediaType);
  }, [activeMediaType]);

  useEffect(() => {
    if (!navigationMounted) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [navigationMounted]);

  useEffect(() => {
    document.body.classList.toggle("mobileSearchOpen", searchOpen);
    return () => document.body.classList.remove("mobileSearchOpen");
  }, [searchOpen]);

  useEffect(() => {
    if (!navigationMounted) return;
    const frame = window.requestAnimationFrame(() => setNavigationOpen(true));
    return () => window.cancelAnimationFrame(frame);
  }, [navigationMounted]);

  useEffect(() => () => clearNavigationCloseTimer(), [clearNavigationCloseTimer]);

  useEffect(() => {
    if (!navigationMounted && !searchOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      closeNavigation();
      setSearchOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [closeNavigation, navigationMounted, searchOpen]);

  const navigate = (next: Screen) => {
    closeNavigation();
    setSearchOpen(false);
    onNavigate(next);
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearchOpen(false);
    onSearch(trimmed, mediaType);
  };

  return (
    <div className="mobileChrome">
      <header className="mobileTopBar">
        {searchOpen ? (
          <form className="mobileSearchHeaderForm" role="search" onSubmit={submitSearch}>
            <IconButton className="mobileSearchBack" label="검색 닫기" onClick={() => setSearchOpen(false)}>
              <FontAwesomeIcon icon={faArrowLeft} />
            </IconButton>
            <label className="mobileSearchHeaderInput">
              <span className="srOnly">작품 검색</span>
              <FontAwesomeIcon icon={faMagnifyingGlass} />
              <input
                autoFocus
                inputMode="search"
                placeholder="검색"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </form>
        ) : (
          <div className="mobileTopBarInner">
            <IconButton
              aria-controls="mobile-navigation-drawer"
              aria-expanded={navigationOpen}
              className="mobileMenuButton"
              label={navigationOpen ? "메뉴 닫기" : "메뉴 열기"}
              onClick={() => {
                if (navigationOpen) closeNavigation();
                else openNavigation();
              }}
            >
              <FontAwesomeIcon icon={faBars} />
            </IconButton>
            <button className="mobileBrand" onClick={() => navigate({ kind: "home" })} type="button">Plot</button>
            <IconButton
              className="mobileTopSearch"
              label="작품 검색 열기"
              onClick={() => {
                closeNavigation();
                setSearchOpen(true);
              }}
            >
              <FontAwesomeIcon icon={faMagnifyingGlass} />
            </IconButton>
            <SidebarProfile avatar={avatar} username={username} />
          </div>
        )}
        {searchOpen && (
          <section aria-label="검색 범위" className="mobileSearchDock">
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
        )}
      </header>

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
            onTransitionEnd={(event) => {
              if (!navigationOpen && event.currentTarget === event.target && event.propertyName === "transform") {
                clearNavigationCloseTimer();
                setNavigationMounted(false);
              }
            }}
          >
            <nav aria-label="라이브러리 분류" className="mobileLibraryNavigation">
              <button aria-current={screen.kind === "home" ? "page" : undefined} onClick={() => navigate({ kind: "home" })} type="button">
                <FontAwesomeIcon icon={faHouse} />
                <span>홈</span>
              </button>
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
