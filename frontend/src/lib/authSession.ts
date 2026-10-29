const authSessionKey = "plot-auth-session";

/** What a tab keeps for itself, such as a collage in progress, belongs to the account that made it. */
function clearTabState() {
  try {
    window.sessionStorage.clear();
  } catch {
    // Nothing was kept.
  }
}

export function completeAuthTransition(path: "/" | "/login") {
  clearTabState();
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
    if (event.key !== authSessionKey) return;
    clearTabState();
    window.location.reload();
  });
  window.addEventListener("pageshow", (event) => {
    // Back/forward restoration must not resurrect another account's document.
    if (event.persisted) window.location.reload();
  });
}
