import { type Translate } from "../../i18n";
import type { MediaCategory, SearchResult } from "../../types/media";
import { getMediaByline } from "../../lib/mediaByline";
import { catalogCategory, getCategoryLabel, getProviderName, mediaFormatLabels } from "../../lib/mediaDefinitions";

export function getSearchResultSummary(t: Translate, result: SearchResult, searchCategory: MediaCategory | "", showProvider = false): string {
  const { preview } = result; const category = catalogCategory(result);
  const compact = (value: string) => value.replace(/\s+/g, "").toLowerCase(); const title = compact(result.title);
  const gameType = preview.game_type;
  const edition = preview.edition?.trim() || ""; let volume = preview.volume?.trim() || "";
  const volumeNumber = volume.match(/^(\d+)\s*권?$/);
  if (volumeNumber) { const number = Number(volumeNumber[1]); volume = new RegExp(`(^|\\D)0*${number}(\\D|$)`).test(result.title) ? "" : t("common.format.volumeQuantity", { value: number }); }
  const details = [
    /개정|증보|합본|세트|큰\s*글[자씨]|축약|완역|특별판|한정판|large\s*print|revised|omnibus/i.test(edition) ? edition : "",
    volume, preview.version_title ?? "",
    gameType && gameType !== "Main Game" ? mediaFormatLabels(t)[gameType] : "",
    getMediaByline(result)
  ].filter((value): value is string => !!value?.trim() && !title.includes(compact(value)));
  const parts = [category !== searchCategory ? getCategoryLabel(t, category) : "", ...details, result.release_year ? String(result.release_year) : "", showProvider ? getProviderName(t, result.source.provider) : ""];
  const seen = new Set<string>();
  return parts.filter((value) => { const key = compact(value); if (!key || seen.has(key)) return false; seen.add(key); return true; }).map((value) => value.trim()).join(" · ");
}
