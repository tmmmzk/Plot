import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { faArrowRightFromBracket, faChevronRight, faMagnifyingGlass, faUser } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { logout } from "../../api";
import { getMediaTypeLabel, mediaTypes } from "../../lib/media";
import { navigateToAuth } from "../../app/routing";
import type { MediaType } from "../../types";
import { LoadingSpinner } from "../ui";

export function SidebarProfile({ avatar, username }: { avatar: string; username: string }) {
  const queryClient = useQueryClient();
  const [menuMounted, setMenuMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.setQueryData(["bootstrap"], null);
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "bootstrap" });
      navigateToAuth("login", true);
    }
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
        <span className="profileTriggerName">{username}</span>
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
