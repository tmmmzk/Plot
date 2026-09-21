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
  faUser
} from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { logout } from "../../api/auth";
import { getMediaTypeLabel, mediaTypes } from "../../lib/mediaDefinitions";
import { completeAuthTransition } from "../../lib/authSession";
import type { Navigate, Screen } from "../../app/routing";
import type { MediaType } from "../../types/media";
import { LoadingSpinner, OverflowText } from "../ui";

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
          <button className={screen.kind === "home" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "home" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faHouse} />홈</span>
          </button>
          <button className={screen.kind === "discover" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "discover", mediaType: "movie" })} type="button">
            <span className="navLabel"><FontAwesomeIcon icon={faCompass} />둘러보기</span>
          </button>
        </div>
        <div className="categoryNav">
          {mediaTypes.map((type) => (
            <div className={type.value === "tv" ? "categoryNavGroup" : undefined} key={type.value}>
              <button
                className={screen.kind === "category" && screen.mediaType === type.value ? "navItem active" : "navItem"}
                onClick={() => onNavigate({ kind: "category", mediaType: type.value })}
                type="button"
              >
                <span className="navLabel"><FontAwesomeIcon icon={type.icon} /><span>{type.label}</span></span>
                <span className="navCount">{counts[type.value] ?? 0}</span>
              </button>
              {type.value === "tv" && (
                <button
                  className={screen.kind === "tv-series" ? "navItem navSubItem active" : "navItem navSubItem"}
                  onClick={() => onNavigate({ kind: "tv-series" })}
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
        <button aria-label="리스트" className={screen.kind === "lists" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "lists" })} type="button">
          <span className="navLabel"><FontAwesomeIcon icon={faListUl} /><span className="utilityNavText">리스트</span></span>
        </button>
        <button aria-label="일정 캘린더" className={screen.kind === "calendar" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "calendar" })} type="button">
          <span className="navLabel"><FontAwesomeIcon icon={faCalendarDays} /><span className="utilityNavText">캘린더</span></span>
        </button>
        <button aria-label="타임라인" className={screen.kind === "timeline" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "timeline" })} type="button">
          <span className="navLabel"><FontAwesomeIcon icon={faClockRotateLeft} /><span className="utilityNavText">타임라인</span></span>
        </button>
        <button aria-label="통계" className={screen.kind === "stats" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "stats" })} type="button">
          <span className="navLabel"><FontAwesomeIcon icon={faChartSimple} /><span className="utilityNavText">통계</span></span>
        </button>
        <button aria-label="설정" className={screen.kind === "settings" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "settings", tab: "account" })} type="button">
          <span className="navLabel"><FontAwesomeIcon icon={faGear} /><span className="utilityNavText">설정</span></span>
        </button>
        <SidebarProfile avatar={avatar} username={username} />
      </nav>
    </aside>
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
