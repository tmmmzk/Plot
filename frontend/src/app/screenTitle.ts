import { type Translate } from "../i18n";
import { categoryLabels, seasonNumberLabel } from "../lib/mediaDefinitions";
import type { Screen } from "./routing";

/** The tab title a screen has from its address and the library alone; a list names itself once it has loaded. */
export function screenTitle(t: Translate, screen: Screen, work?: { title: string }) {
  switch (screen.kind) {
    case "discover": return t("app.nav.discover");
    case "category": return categoryLabels(t)[screen.category];
    case "detail": return work?.title;
    case "catalog": return work?.title ?? screen.result.title;
    case "season": {
      const title = work?.title ?? (screen.target.kind === "catalog" ? screen.target.result.title : undefined);
      return title && `${title} ${seasonNumberLabel(t, screen.season)}`;
    }
    case "search": return screen.query ? t("app.titles.searchResults", { query: screen.query }) : t("app.titles.search");
    case "lists": return screen.listId === undefined ? t("app.nav.lists") : undefined;
    case "calendar": return t("app.nav.calendar");
    case "timeline": return t("app.nav.timeline");
    case "stats": return t("app.nav.stats");
    case "replay": return t("app.titles.replay", { year: screen.year ?? new Date().getFullYear() });
    case "tools": return screen.tool === "collage" ? t("app.titles.collage") : t("app.nav.tools");
    case "settings": return screen.tab === "info" ? t("settings.tabs.info") : t("app.titles.settings", { tab: t(`settings.tabs.${screen.tab}`) });
    default: return undefined;
  }
}
