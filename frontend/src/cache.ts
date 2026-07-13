export const CLIENT_CACHE_TTL_HOURS = 24;
export const CLIENT_CACHE_TTL_MS = CLIENT_CACHE_TTL_HOURS * 60 * 60 * 1000;
export const ACTIVE_MEDIA_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const STABLE_MEDIA_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

type CacheableMetadata = { media_status?: string; release_date?: string };

export function mediaClientCacheTtl(metadata?: CacheableMetadata): number {
  const status = (metadata?.media_status ?? "").toUpperCase();
  if (["FINISHED", "ENDED", "CANCELED", "CANCELLED", "RELEASED"].includes(status)) {
    return STABLE_MEDIA_CACHE_TTL_MS;
  }
  if (["NOT_YET_RELEASED", "PLANNED", "UPCOMING"].includes(status)) {
    return 60 * 60 * 1000;
  }
  return ACTIVE_MEDIA_CACHE_TTL_MS;
}

const imageCacheMarkers = ["-images-", "-image-meta-"];

export function registerImageCacheWorker() {
  if (!("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => undefined);
}

export async function clearClientImageCaches() {
  if (!("caches" in window)) return;
  const names = await window.caches.keys();
  await Promise.all(names
    .filter((name) => imageCacheMarkers.some((marker) => name.includes(marker)))
    .map((name) => window.caches.delete(name)));
}
