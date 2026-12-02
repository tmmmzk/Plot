import { faBars, faMagnifyingGlass, faXmark } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { SidebarProfile, isNavigationActive, primaryNavigation, utilityNavigation } from "./AppChrome";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { mediaCategories } from "../../lib/mediaDefinitions";
import type { Screen } from "../../app/routing";
import type { MediaCategory } from "../../types/media";
import { IconButton } from "../ui";
import { acquireBodyScrollLock, overlayFocusableElements, trapOverlayTab } from "../../lib/overlay";
import { cx } from "../../lib/cx";
import { useT } from "../../i18n";
import styles from "./mobile-chrome.module.css";

type MobileChromeProps = {
  activeCategory: MediaCategory | "";
  avatar: string;
  counts: Partial<Record<string, number>>;
  initialQuery: string;
  screen: Screen;
  username: string;
  workCategory: MediaCategory | "";
  onNavigate: (screen: Screen) => void;
  onSearch: (query: string, category: MediaCategory | "") => void;
};

export function MobileChrome({
  activeCategory,
  avatar,
  counts,
  initialQuery,
  onNavigate,
  onSearch,
  screen,
  username,
  workCategory
}: MobileChromeProps) {
  const t = useT();
  const [navigationMounted, setNavigationMounted] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [searchMounted, setSearchMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<MediaCategory | "">(activeCategory);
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
    setCategory(activeCategory);
  }, [activeCategory]);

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
    onSearch(trimmed, category);
  };

  return (
    <div className={styles.chrome}>
      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <IconButton
            aria-controls="mobile-navigation-drawer"
            aria-expanded={navigationOpen}
            className={styles.menuButton}
            label={navigationOpen ? t("app.nav.closeMenu") : t("app.nav.openMenu")}
            onClick={() => {
              searchReturnFocusRef.current = null;
              closeSearch();
              if (navigationOpen) closeNavigation();
              else openNavigation();
            }}
          >
            <FontAwesomeIcon icon={faBars} />
          </IconButton>
          <button className={styles.brand} onClick={() => navigate({ kind: "home" })} type="button">Plot</button>
          <IconButton
            aria-controls="mobile-search-panel"
            aria-expanded={searchOpen}
            className={styles.topSearch}
            label={t("app.search.open")}
            onClick={() => {
              navigationReturnFocusRef.current = null;
              closeNavigation();
              openSearch();
            }}
          >
            <FontAwesomeIcon icon={faMagnifyingGlass} />
          </IconButton>
          <SidebarProfile avatar={avatar} topBar username={username} />
        </div>
      </header>

      {searchMounted && (
        <>
          <button
            aria-hidden={!searchOpen}
            aria-label={t("app.search.close")}
            className={cx(styles.searchScrim, searchOpen && styles.open)}
            onClick={closeSearch}
            tabIndex={-1}
            type="button"
          />
          <section
            aria-hidden={!searchOpen}
            aria-label={t("app.search.label")}
            aria-modal="true"
            className={cx(styles.searchPanel, searchOpen && styles.open)}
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
            <form className={styles.searchForm} role="search" onSubmit={submitSearch}>
              <label className={styles.searchInput}>
                <span className="srOnly">{t("app.search.label")}</span>
                <FontAwesomeIcon icon={faMagnifyingGlass} />
                <input
                  autoFocus
                  inputMode="search"
                  placeholder={t("app.search.mobilePlaceholder")}
                  ref={searchInputRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            </form>
            <div aria-label={t("app.search.scopeGroup")} className={styles.scopeRail} role="group">
              <button aria-pressed={category === ""} onClick={() => setCategory("")} type="button">{t("app.search.all")}</button>
              {mediaCategories(t).map((type) => (
                <button
                  aria-pressed={category === type.value}
                  key={type.value}
                  onClick={() => setCategory(type.value)}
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
            aria-label={t("app.nav.closeMenu")}
            className={cx(styles.navigationScrim, navigationOpen && styles.open)}
            onClick={closeNavigation}
            tabIndex={-1}
            type="button"
          />
          <aside
            aria-hidden={!navigationOpen}
            aria-label={t("app.nav.menu")}
            className={cx(styles.drawer, navigationOpen && styles.open)}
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
            <header className={styles.drawerHeader}>
              <strong>Plot</strong>
              <IconButton className={styles.drawerClose} label={t("app.nav.closeMenu")} onClick={closeNavigation}>
                <FontAwesomeIcon icon={faXmark} />
              </IconButton>
            </header>
            <nav aria-label={t("app.nav.libraryCategories")} className={styles.libraryNav}>
              <div className={styles.libraryPrimary}>
                {primaryNavigation.map((item) => (
                  <button aria-current={isNavigationActive(item.target, screen, workCategory) ? "page" : undefined} key={item.label} onClick={() => navigate(item.target)} type="button">
                    <FontAwesomeIcon icon={item.icon} />
                    <span>{t(item.label)}</span>
                  </button>
                ))}
              </div>
              {mediaCategories(t).map((type) => (
                <div className={styles.libraryGroup} key={type.value}>
                  <button
                    aria-current={isNavigationActive({ kind: "category", category: type.value }, screen, workCategory) ? "page" : undefined}
                    onClick={() => navigate({ kind: "category", category: type.value })}
                    type="button"
                  >
                    <FontAwesomeIcon icon={type.icon} />
                    <span>{type.label}</span>
                    <strong>{counts[type.value]}</strong>
                  </button>
                </div>
              ))}
            </nav>
            <nav aria-label={t("app.nav.otherScreens")} className={styles.utilityNav}>
              {utilityNavigation.map((item) => (
                <button aria-current={isNavigationActive(item.target, screen, workCategory) ? "page" : undefined} key={item.label} onClick={() => navigate(item.target)} type="button">
                  <FontAwesomeIcon icon={item.icon} />
                  <span>{t(item.label)}</span>
                </button>
              ))}
            </nav>
          </aside>
        </>
      )}
    </div>
  );
}
