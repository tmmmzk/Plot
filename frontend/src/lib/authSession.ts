const authSessionKey = "plot-auth-session";
const sessionEndedKey = "plot-session-ended";

/** What a tab keeps for itself, such as a collage in progress, belongs to the account that made it. */
function clearTabState() {
  try {
    window.sessionStorage.clear();
  } catch {
    // Nothing was kept.
  }
}

export function completeAuthTransition(path: string) {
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

let signedIn = false;
let ending = false;

/** Whether the signed-in app is on screen, so that a refused request means its session ended. */
export function setSignedIn(value: boolean) {
  signedIn = value;
}

/** A request found the session over. The same page is loaded again, which shows sign-in in its place and
 * discards the ended account's caches; several refusals at once load it once. */
export function endSession() {
  if (!signedIn || ending) return;
  ending = true;
  clearTabState();
  try {
    window.sessionStorage.setItem(sessionEndedKey, "1");
  } catch {
    // Sign-in still shows, only without saying why.
  }
  window.location.reload();
}

/** Whether sign-in shows because the session ended. */
export function sessionEnded() {
  try {
    return window.sessionStorage.getItem(sessionEndedKey) !== null;
  } catch {
    return false;
  }
}

/** Once sign-in has said why it shows, loading the page again does not say it again. */
export function forgetSessionEnded() {
  try {
    window.sessionStorage.removeItem(sessionEndedKey);
  } catch {
    // Nothing was kept.
  }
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
