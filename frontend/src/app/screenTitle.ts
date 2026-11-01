import { mediaTypeLabels, seasonNumberLabel } from "../lib/mediaDefinitions";
import type { Screen } from "./routing";
import { settingsTabs } from "./settingsTabs";

/** The tab title a screen has from its address and the library alone; a list names itself once it has loaded. */
export function screenTitle(screen: Screen, work?: { title: string }) {
  switch (screen.kind) {
    case "discover": return "둘러보기";
    case "category": return mediaTypeLabels[screen.mediaType];
    case "detail": return work?.title;
    case "catalog": return work?.title ?? screen.result.title;
    case "season": {
      const title = work?.title ?? (screen.target.kind === "catalog" ? screen.target.result.title : undefined);
      return title && `${title} ${seasonNumberLabel(screen.season)}`;
    }
    case "search": return screen.query ? `${screen.query} 검색 결과` : "검색";
    case "lists": return screen.listId === undefined ? "리스트" : undefined;
    case "calendar": return "캘린더";
    case "timeline": return "타임라인";
    case "stats": return "통계";
    case "replay": return `${screen.year ?? new Date().getFullYear()} Replay`;
    case "tools": return screen.tool === "collage" ? "콜라주" : "도구";
    case "settings": return screen.tab === "info" ? "정보" : `${settingsTabs.find((tab) => tab.key === screen.tab)?.label} 설정`;
    default: return undefined;
  }
}
