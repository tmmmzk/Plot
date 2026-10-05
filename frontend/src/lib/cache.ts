import type { Catalog, ReleaseCode } from "../types/media";

export const CLIENT_CACHE_TTL_HOURS = 24;
export const CLIENT_CACHE_TTL_MS = CLIENT_CACHE_TTL_HOURS * 60 * 60 * 1000;
export const AUTH_POSTER_MANIFEST_CACHE_TTL_MS = 60 * 1000;
export const AUTH_POSTER_RANKING_CACHE_TTL_MS = 60 * 60 * 1000;
export const ACTIVE_MEDIA_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const STABLE_MEDIA_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// How long a work's details stay in memory once no screen shows them. A browser timer cannot wait past
// about 24.8 days, and a longer gcTime fires at once and drops the query as soon as its screen closes.
export const MEDIA_GC_TIME_MS = 14 * 24 * 60 * 60 * 1000;

export function mediaClientCacheTtl(releaseStatus?: ReleaseCode | null): number {
  if (releaseStatus === "finished" || releaseStatus === "cancelled") return STABLE_MEDIA_CACHE_TTL_MS;
  if (releaseStatus === "upcoming") return 60 * 60 * 1000;
  return ACTIVE_MEDIA_CACHE_TTL_MS;
}

export function catalogCacheTtl(catalog?: Catalog): number {
  return mediaClientCacheTtl(catalog?.screen?.status?.code ?? catalog?.publication?.status?.code ?? catalog?.game?.status?.code);
}

const imageCacheMarkers = ["-images-", "-image-meta-"];

export function removeLegacyImageCacheWorker() {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.getRegistrations()
    .then(async (registrations) => {
      await Promise.all(registrations
        .filter((registration) => {
          const scriptUrl = registration.active?.scriptURL
            ?? registration.waiting?.scriptURL
            ?? registration.installing?.scriptURL
            ?? "";
          return new URL(scriptUrl || "/", window.location.origin).pathname === "/sw.js";
        })
        .map((registration) => registration.unregister()));
      await clearClientImageCaches();
    })
    .catch(() => undefined);
}

export async function clearClientImageCaches() {
  if (!("caches" in window)) return;
  const names = await window.caches.keys();
  await Promise.all(names
    .filter((name) => imageCacheMarkers.some((marker) => name.includes(marker)))
    .map((name) => window.caches.delete(name)));
}
