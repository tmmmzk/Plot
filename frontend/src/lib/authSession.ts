const authSessionKey = "plot-auth-session";

export function completeAuthTransition(path: "/" | "/login") {
  try {
    // Only an event marker is stored; no account data belongs in localStorage.
    window.localStorage.setItem(authSessionKey, `${Date.now()}:${Math.random()}`);
  } catch {
    // The current tab must still start fresh when storage is unavailable.
  }
  // A new document discards query caches, component state and pending callbacks.
  window.location.replace(path);
}

export function installAuthSessionSync() {
  window.addEventListener("storage", (event) => {
    if (event.key === authSessionKey) window.location.reload();
  });
  window.addEventListener("pageshow", (event) => {
    // Back/forward restoration must not resurrect another account's document.
    if (event.persisted) window.location.reload();
  });
}
