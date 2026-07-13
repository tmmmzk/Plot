export const CLIENT_CACHE_TTL_HOURS = 24;
export const CLIENT_CACHE_TTL_MS = CLIENT_CACHE_TTL_HOURS * 60 * 60 * 1000;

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
