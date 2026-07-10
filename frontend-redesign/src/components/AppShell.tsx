import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { faArrowRightFromBracket, faChartSimple, faGear, faHouse, faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";

import { mediaTypeLabel, mediaTypes } from "../constants";
import type { MediaType, Screen } from "../types";

export function AppShell({
  children,
  counts,
  screen,
  searchMediaType,
  searchQuery,
  motionEnabled,
  onNavigate,
  onSearch
}: {
  children: ReactNode;
  counts: Record<MediaType, number>;
  screen: Screen;
  searchMediaType: MediaType | "";
  searchQuery: string;
  motionEnabled: boolean;
  onNavigate: (screen: Screen) => void;
  onSearch: (query: string, mediaType: MediaType | "") => void;
}) {
  return (
    <div className={`appShell${motionEnabled ? "" : " motionDisabled"}`}>
      <Sidebar counts={counts} screen={screen} onNavigate={onNavigate} />
      <main className="workspace">
        <TopSearchBar activeMediaType={searchMediaType} initialQuery={searchQuery} onSearch={onSearch} />
        {children}
      </main>
    </div>
  );
}

function Sidebar({ counts, screen, onNavigate }: { counts: Record<MediaType, number>; screen: Screen; onNavigate: (screen: Screen) => void }) {
  return (
    <aside className="sidebar" aria-label="Trackit 탐색">
      <button className="brandButton" onClick={() => onNavigate({ kind: "home" })} type="button">
        Trackit
      </button>
      <nav className="sidebarNav" aria-label="라이브러리">
        <button className={screen.kind === "home" ? "navItem active" : "navItem"} onClick={() => onNavigate({ kind: "home" })} type="button">
          <span className="navLabel">
            <FontAwesomeIcon icon={faHouse} />
            홈
          </span>
        </button>
        <div className="categoryNav">
          {mediaTypes.map((type) => (
            <button
              className={screen.kind === "category" && screen.mediaType === type.value ? "navItem active" : "navItem"}
              key={type.value}
              onClick={() => onNavigate({ kind: "category", mediaType: type.value })}
              type="button"
            >
              <span>{type.label}</span>
              <span className="navCount">{counts[type.value]}</span>
            </button>
          ))}
        </div>
      </nav>
      <nav className="sidebarUtilityNav" aria-label="계정 및 설정">
        <UtilityNavItem active={screen.kind === "stats"} icon={faChartSimple} label="통계" onClick={() => onNavigate({ kind: "stats" })} />
        <UtilityNavItem active={screen.kind === "settings"} icon={faGear} label="설정" onClick={() => onNavigate({ kind: "settings" })} />
        <UtilityNavItem
          active={screen.kind === "logout"}
          icon={faArrowRightFromBracket}
          label="로그아웃"
          onClick={() => onNavigate({ kind: "logout" })}
        />
      </nav>
    </aside>
  );
}

function UtilityNavItem({ active, icon, label, onClick }: { active: boolean; icon: IconDefinition; label: string; onClick: () => void }) {
  return (
    <button className={active ? "navItem active" : "navItem"} onClick={onClick} type="button">
      <span className="navLabel">
        <FontAwesomeIcon icon={icon} />
        <span className="utilityNavText">{label}</span>
      </span>
    </button>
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

  useEffect(() => setQuery(initialQuery), [initialQuery]);
  useEffect(() => setMediaType(activeMediaType), [activeMediaType]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextQuery = query.trim();
    if (nextQuery) {
      onSearch(nextQuery, mediaType);
    }
  };

  return (
    <div className="searchOverlay">
      <form className="searchBar" role="search" onSubmit={submit}>
        <FontAwesomeIcon icon={faMagnifyingGlass} />
        <input
          aria-label="작품 검색"
          placeholder={`${mediaTypeLabel(mediaType)} 검색`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="searchScope">
          <span className="srOnly">검색 범위</span>
          <select value={mediaType} onChange={(event) => setMediaType(event.target.value as MediaType | "")}>
            <option value="">전체</option>
            {mediaTypes.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </label>
      </form>
    </div>
  );
}
