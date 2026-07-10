const IMAGE_CACHE = "trackit-images-v1";
const IMAGE_META_CACHE = "trackit-image-meta-v1";
const CACHE_PREFIXES = ["trackit-images-", "trackit-image-meta-"];
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const META_PATH = "/__trackit-image-cache-meta__";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.map((name) => (
      CACHE_PREFIXES.some((prefix) => name.startsWith(prefix))
      && name !== IMAGE_CACHE
      && name !== IMAGE_META_CACHE
        ? caches.delete(name)
        : Promise.resolve(false)
    )));
    await removeExpiredEntries();
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.destination !== "image" || request.mode !== "no-cors") return;

  const url = new URL(request.url);
  if (url.protocol !== "https:" || url.origin === self.location.origin) return;
  event.respondWith(cacheImage(request));
});

async function cacheImage(request) {
  const imageCache = await caches.open(IMAGE_CACHE);
  const metaCache = await caches.open(IMAGE_META_CACHE);
  const metaRequest = metadataRequest(request.url);
  const [cached, metadata] = await Promise.all([
    imageCache.match(request),
    metaCache.match(metaRequest)
  ]);
  const cachedAt = metadata ? Number(await metadata.text()) : 0;
  const fresh = cached && Number.isFinite(cachedAt) && Date.now() - cachedAt < CACHE_TTL_MS;
  if (fresh) return cached;

  if (cached) {
    await Promise.all([
      imageCache.delete(request, { ignoreVary: true }),
      metaCache.delete(metaRequest)
    ]);
  }

  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response.ok || response.type === "opaque") {
      await Promise.all([
        imageCache.put(request, response.clone()),
        metaCache.put(metaRequest, new Response(String(Date.now())))
      ]).catch(() => undefined);
    }
    return response;
  } catch (error) {
    if (cached) return cached;
    throw error;
  }
}

function metadataRequest(imageUrl) {
  return new Request(`${self.location.origin}${META_PATH}?url=${encodeURIComponent(imageUrl)}`);
}

async function removeExpiredEntries() {
  const [imageCache, metaCache] = await Promise.all([
    caches.open(IMAGE_CACHE),
    caches.open(IMAGE_META_CACHE)
  ]);
  const metadataRequests = await metaCache.keys();
  await Promise.all(metadataRequests.map(async (request) => {
    const metadata = await metaCache.match(request);
    const cachedAt = metadata ? Number(await metadata.text()) : 0;
    if (Number.isFinite(cachedAt) && Date.now() - cachedAt < CACHE_TTL_MS) return;
    const imageUrl = new URL(request.url).searchParams.get("url");
    await metaCache.delete(request);
    if (imageUrl) await imageCache.delete(imageUrl, { ignoreVary: true });
  }));
}
