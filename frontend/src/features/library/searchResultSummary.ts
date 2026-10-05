import type { MediaType, SearchResult } from "../../types/media";
import { getMediaByline } from "../../lib/mediaByline";
import { getMediaTypeLabel, getProviderName, mediaFormatLabels } from "../../lib/mediaDefinitions";

export function getSearchResultSummary(result: SearchResult, searchCategory: MediaType | "", showProvider = false): string {
  const { catalog } = result; const category = result.context_category || result.classification?.automatic || result.media_type;
  const compact = (value: string) => value.replace(/\s+/g, "").toLowerCase(); const title = compact(result.title);
  const selectedEdition = catalog.publication?.edition; const gameType = catalog.game?.game_type;
  const edition = selectedEdition?.statement?.trim() || ""; let volume = selectedEdition?.volume_label?.trim() || "";
  const volumeNumber = volume.match(/^(\d+)\s*권?$/);
  if (volumeNumber) { const number = Number(volumeNumber[1]); volume = new RegExp(`(^|\\D)0*${number}(\\D|$)`).test(result.title) ? "" : `${number}권`; }
  const details = [
    /개정|증보|합본|세트|큰\s*글[자씨]|축약|완역|특별판|한정판|large\s*print|revised|omnibus/i.test(edition) ? edition : "",
    volume, catalog.game?.version_title ?? "",
    gameType && gameType !== "Main Game" ? mediaFormatLabels[gameType] : "",
    getMediaByline(result)
  ].filter((value): value is string => !!value?.trim() && !title.includes(compact(value)));
  const parts = [category !== searchCategory ? getMediaTypeLabel(category) : "", ...details, result.release_year ? String(result.release_year) : "", showProvider ? getProviderName(result.source.provider) : ""];
  const seen = new Set<string>();
  return parts.filter((value) => { const key = compact(value); if (!key || seen.has(key)) return false; seen.add(key); return true; }).map((value) => value.trim()).join(" · ");
}
