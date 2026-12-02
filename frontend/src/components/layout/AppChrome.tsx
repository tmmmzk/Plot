import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import {
  faArrowRightFromBracket,
  faCalendarDays,
  faChartSimple,
  faChevronRight,
  faClockRotateLeft,
  faCompass,
  faGear,
  faHouse,
  faListUl,
  faMagnifyingGlass,
  type IconDefinition
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { logout } from "../../api/auth";
import { type PlainMessageKey, useT } from "../../i18n";
import { getCategoryLabel, mediaCategories } from "../../lib/mediaDefinitions";
import { completeAuthTransition } from "../../lib/authSession";
import type { Navigate, Screen } from "../../app/routing";
import type { MediaCategory } from "../../types/media";
import { LoadingSpinner, OverflowText, UserAvatar } from "../ui";
import { cx } from "../../lib/cx";
import styles from "./app-chrome.module.css";

// The screens the desktop sidebar and the mobile menu both link to, in the order they show them.
type NavigationItem = { label: PlainMessageKey; icon: IconDefinition; target: Screen };
export const primaryNavigation: NavigationItem[] = [
  { label: "app.nav.home", icon: faHouse, target: { kind: "home" } },
  { label: "app.nav.discover", icon: faCompass, target: { kind: "discover", category: "movie" } }
];
export const utilityNavigation: NavigationItem[] = [
  { label: "app.nav.lists", icon: faListUl, target: { kind: "lists" } },
  { label: "app.nav.calendar", icon: faCalendarDays, target: { kind: "calendar" } },
  { label: "app.nav.timeline", icon: faClockRotateLeft, target: { kind: "timeline" } },
  { label: "app.nav.stats", icon: faChartSimple, target: { kind: "stats" } },
  { label: "app.nav.settings", icon: faGear, target: { kind: "settings", tab: "account" } }
];

// Whether a menu item stands for the screen shown; a work stays under the category it is shown in, which its address
// and the provider's kind of record do not decide, and Replay under stats.
export function isNavigationActive(target: Screen, screen: Screen, workCategory: MediaCategory | "") {
  if (target.kind === "category") {
    if (screen.kind === "category") return screen.category === target.category;
    return ["catalog", "detail", "season"].includes(screen.kind) && workCategory === target.category;
  }
  if (target.kind === "stats") return screen.kind === "stats" || screen.kind === "replay";
  return screen.kind === target.kind;
}

// `topBar` is the mobile top bar's menu: the picture alone, opening downward.
export function SidebarProfile({ avatar, topBar = false, username }: { avatar: string; topBar?: boolean; username: string }) {
  const t = useT();
  const [menuMounted, setMenuMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => completeAuthTransition("/login")
  });

  useEffect(() => {
    if (!menuMounted) return;
    const frame = window.requestAnimationFrame(() => setOpen(true));
    return () => window.cancelAnimationFrame(frame);
  }, [menuMounted]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const toggleMenu = () => {
    if (open || menuMounted) {
      setOpen(!open);
      return;
    }
    setMenuMounted(true);
  };

  return (
    <div
      className={cx(styles.profile, topBar && styles.topBar)}
      ref={rootRef}
      // Escape closes the menu and gives focus back to its button, as the app's popovers do.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button aria-expanded={open} aria-label={t("app.account.menu", { username })} className={styles.trigger} onClick={toggleMenu} ref={triggerRef} type="button">
        <UserAvatar avatar={avatar} username={username} />
        <OverflowText className={styles.triggerName} focusParent tooltip={username}>{username}</OverflowText>
        <FontAwesomeIcon className={cx(styles.chevron, open && styles.open)} icon={faChevronRight} />
      </button>
      {menuMounted && (
        <div
          aria-hidden={!open}
          className={cx(styles.flyout, open && styles.open)}
          onTransitionEnd={(event) => {
            if (!open && event.currentTarget === event.target && event.propertyName === "transform") {
              setMenuMounted(false);
            }
          }}
        >
          <button aria-busy={logoutMutation.isPending || undefined} className={styles.logout} disabled={logoutMutation.isPending} onClick={() => logoutMutation.mutate()} tabIndex={open ? undefined : -1} type="button">
            {logoutMutation.isPending ? <LoadingSpinner /> : <FontAwesomeIcon icon={faArrowRightFromBracket} />}
            {logoutMutation.isPending ? t("app.account.loggingOut") : t("app.account.logout")}
          </button>
          {logoutMutation.error && <span className={styles.menuError}>{logoutMutation.error.message}</span>}
        </div>
      )}
    </div>
  );
}

export function DesktopSidebar({
  avatar,
  counts,
  onNavigate,
  screen,
  username,
  workCategory
}: {
  avatar: string;
  /** Each category's cards; none while they load. */
  counts: Partial<Record<string, number>>;
  onNavigate: Navigate;
  screen: Screen;
  username: string;
  workCategory: MediaCategory | "";
}) {
  const t = useT();
  return (
    <aside className={styles.sidebar} aria-label={t("app.nav.sidebar")}>
      <button className={styles.brand} onClick={() => onNavigate({ kind: "home" })} type="button">
        Plot
      </button>

      <nav className={styles.nav} aria-label={t("app.nav.library")}>
        <div className={styles.primaryNav}>
          {primaryNavigation.map((item) => (
            <SidebarItem item={item} key={item.label} onNavigate={onNavigate} screen={screen} workCategory={workCategory}>
              <span className={styles.label}><FontAwesomeIcon icon={item.icon} />{t(item.label)}</span>
            </SidebarItem>
          ))}
        </div>
        <div className={styles.categoryNav}>
          {mediaCategories(t).map((type) => (
            <SidebarItem item={{ target: { kind: "category", category: type.value } }} key={type.value} onNavigate={onNavigate} screen={screen} workCategory={workCategory}>
              <span className={styles.label}><FontAwesomeIcon icon={type.icon} /><span>{type.label}</span></span>
              <span className={styles.count}>{counts[type.value]}</span>
            </SidebarItem>
          ))}
        </div>
      </nav>
      <nav className={styles.utilityNav} aria-label={t("app.nav.utility")}>
        {utilityNavigation.map((item) => (
          <SidebarItem item={item} key={item.label} label={t(item.label)} onNavigate={onNavigate} screen={screen} workCategory={workCategory}>
            <span className={styles.label}><FontAwesomeIcon icon={item.icon} /><span>{t(item.label)}</span></span>
          </SidebarItem>
        ))}
        <SidebarProfile avatar={avatar} username={username} />
      </nav>
    </aside>
  );
}

// A sidebar button that marks, and tells screen readers, which screen is shown.
function SidebarItem({ children, className, item, label, onNavigate, screen, workCategory }: {
  children: ReactNode;
  className?: string;
  item: { target: Screen };
  // The utility items collapse to their icons, so they keep their names for screen readers.
  label?: string;
  onNavigate: Navigate;
  screen: Screen;
  workCategory: MediaCategory | "";
}) {
  const active = isNavigationActive(item.target, screen, workCategory);
  return (
    <button
      aria-current={active ? "page" : undefined}
      aria-label={label}
      className={cx(styles.item, className, active && styles.active)}
      onClick={() => onNavigate(item.target)}
      type="button"
    >
      {children}
    </button>
  );
}

export function TopSearchBar({
  inline = false,
  activeCategory,
  initialQuery,
  onSearch
}: {
  inline?: boolean;
  activeCategory: MediaCategory | "";
  initialQuery: string;
  onSearch: (query: string, category: MediaCategory | "") => void;
}) {
  const t = useT();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<MediaCategory | "">(activeCategory);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    setCategory(activeCategory);
  }, [activeCategory]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed) {
      onSearch(trimmed, category);
    }
  };

  const scopeLabel = category ? getCategoryLabel(t, category) : t("app.search.all");

  return (
    <div className={inline ? styles.searchInline : styles.searchOverlay}>
      <form className={styles.searchBar} role="search" onSubmit={submit}>
        <FontAwesomeIcon icon={faMagnifyingGlass} />
        <input
          aria-label={t("app.search.label")}
          placeholder={t("app.search.placeholder", { scope: scopeLabel })}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label={t("app.search.scope")}
          className={styles.searchScope}
          value={category}
          onChange={(event) => setCategory(event.target.value as MediaCategory | "")}
        >
          <option value="">{t("app.search.all")}</option>
          {mediaCategories(t).map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
        </select>
      </form>
    </div>
  );
}
