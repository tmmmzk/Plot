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
  faUser,
  type IconDefinition
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { logout } from "../../api/auth";
import { getMediaTypeLabel, mediaTypes } from "../../lib/mediaDefinitions";
import { completeAuthTransition } from "../../lib/authSession";
import type { Navigate, Screen } from "../../app/routing";
import type { MediaType } from "../../types/media";
import { LoadingSpinner, OverflowText } from "../ui";
import { cx } from "../../lib/cx";

// The screens the desktop sidebar and the mobile menu both link to, in the order they show them.
type NavigationItem = { label: string; icon: IconDefinition; target: Screen };
export const primaryNavigation: NavigationItem[] = [
  { label: "홈", icon: faHouse, target: { kind: "home" } },
  { label: "둘러보기", icon: faCompass, target: { kind: "discover", mediaType: "movie" } }
];
export const utilityNavigation: NavigationItem[] = [
  { label: "리스트", icon: faListUl, target: { kind: "lists" } },
  { label: "캘린더", icon: faCalendarDays, target: { kind: "calendar" } },
  { label: "타임라인", icon: faClockRotateLeft, target: { kind: "timeline" } },
  { label: "통계", icon: faChartSimple, target: { kind: "stats" } },
  { label: "설정", icon: faGear, target: { kind: "settings", tab: "account" } }
];
export const tvSeriesNavigation: { label: string; target: Screen } = { label: "TV 시리즈", target: { kind: "tv-series" } };

// Whether a menu item stands for the screen shown; a work's detail stays under its category, and Replay under stats.
export function isNavigationActive(target: Screen, screen: Screen) {
  if (target.kind === "category") return (screen.kind === "category" || screen.kind === "detail") && screen.mediaType === target.mediaType;
  if (target.kind === "stats") return screen.kind === "stats" || screen.kind === "replay";
  return screen.kind === target.kind;
}

export function SidebarProfile({ avatar, username }: { avatar: string; username: string }) {
  const [menuMounted, setMenuMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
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
    <div className="sidebarProfile" ref={rootRef}>
      <button aria-expanded={open} aria-label={`${username} 계정 메뉴`} className="profileTrigger" onClick={toggleMenu} type="button">
        <UserAvatar avatar={avatar} username={username} />
        <OverflowText className="profileTriggerName" focusParent tooltip={username}>{username}</OverflowText>
        <FontAwesomeIcon className={open ? "profileChevron open" : "profileChevron"} icon={faChevronRight} />
      </button>
      {menuMounted && (
        <div
          aria-hidden={!open}
          className={`profileFlyout${open ? " isOpen" : ""}`}
          onTransitionEnd={(event) => {
            if (!open && event.currentTarget === event.target && event.propertyName === "transform") {
              setMenuMounted(false);
            }
          }}
        >
          <button aria-busy={logoutMutation.isPending || undefined} className="profileLogout" disabled={logoutMutation.isPending} onClick={() => logoutMutation.mutate()} tabIndex={open ? undefined : -1} type="button">
            {logoutMutation.isPending ? <LoadingSpinner /> : <FontAwesomeIcon icon={faArrowRightFromBracket} />}
            {logoutMutation.isPending ? "로그아웃 중" : "로그아웃"}
          </button>
          {logoutMutation.error && <span className="profileMenuError">{logoutMutation.error.message}</span>}
        </div>
      )}
    </div>
  );
}

export function UserAvatar({ avatar, username }: { avatar: string; username: string }) {
  return (
    <span className="userAvatar">
      {avatar ? <img alt="" src={avatar} /> : username ? <span>{username.slice(0, 1).toUpperCase()}</span> : <FontAwesomeIcon icon={faUser} />}
    </span>
  );
}

export function DesktopSidebar({
  avatar,
  counts,
  onNavigate,
  screen,
  username
}: {
  avatar: string;
  counts: Record<string, number>;
  onNavigate: Navigate;
  screen: Screen;
  username: string;
}) {
  return (
    <aside className="sidebar desktopSidebar" aria-label="Plot 탐색">
      <button className="brandButton" onClick={() => onNavigate({ kind: "home" })} type="button">
        Plot
      </button>

      <nav className="sidebarNav" aria-label="라이브러리">
        <div className="sidebarPrimaryNav">
          {primaryNavigation.map((item) => (
            <SidebarItem item={item} key={item.label} onNavigate={onNavigate} screen={screen}>
              <span className="navLabel"><FontAwesomeIcon icon={item.icon} />{item.label}</span>
            </SidebarItem>
          ))}
        </div>
        <div className="categoryNav">
          {mediaTypes.map((type) => (
            <div className={type.value === "tv" ? "categoryNavGroup" : undefined} key={type.value}>
              <SidebarItem item={{ target: { kind: "category", mediaType: type.value } }} onNavigate={onNavigate} screen={screen}>
                <span className="navLabel"><FontAwesomeIcon icon={type.icon} /><span>{type.label}</span></span>
                <span className="navCount">{counts[type.value] ?? 0}</span>
              </SidebarItem>
              {type.value === "tv" && (
                <SidebarItem className="navSubItem" item={tvSeriesNavigation} onNavigate={onNavigate} screen={screen}>
                  <span className="navLabel"><span className="navBranch" aria-hidden="true" /><span>{tvSeriesNavigation.label}</span></span>
                  <span className="navCount">{counts.tv ?? 0}</span>
                </SidebarItem>
              )}
            </div>
          ))}
        </div>
      </nav>
      <nav className="sidebarUtilityNav" aria-label="계정 및 설정">
        {utilityNavigation.map((item) => (
          <SidebarItem item={item} key={item.label} label={item.label} onNavigate={onNavigate} screen={screen}>
            <span className="navLabel"><FontAwesomeIcon icon={item.icon} /><span className="utilityNavText">{item.label}</span></span>
          </SidebarItem>
        ))}
        <SidebarProfile avatar={avatar} username={username} />
      </nav>
    </aside>
  );
}

// A sidebar button that marks, and tells screen readers, which screen is shown.
function SidebarItem({ children, className, item, label, onNavigate, screen }: {
  children: ReactNode;
  className?: string;
  item: { target: Screen };
  // The utility items collapse to their icons, so they keep their names for screen readers.
  label?: string;
  onNavigate: Navigate;
  screen: Screen;
}) {
  const active = isNavigationActive(item.target, screen);
  return (
    <button
      aria-current={active ? "page" : undefined}
      aria-label={label}
      className={cx("navItem", className, active && "active")}
      onClick={() => onNavigate(item.target)}
      type="button"
    >
      {children}
    </button>
  );
}

export function TopSearchBar({
  inline = false,
  activeMediaType,
  initialQuery,
  onSearch
}: {
  inline?: boolean;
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
    <div className={inline ? "searchInline" : "searchOverlay"}>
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
