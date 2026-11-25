import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faKey } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  completeTwoFactorLogin,
  login as loginUser,
  loginWithPasskey,
  register
} from "../../api/auth";
import { getAuthPosterManifest } from "../../api/admin";
import { AUTH_POSTER_MANIFEST_CACHE_TTL_MS } from "../../lib/cache";
import { authModeFromLocation, isAuthPath, navigateToAuth } from "../../app/routing";
import { completeAuthTransition, forgetSessionEnded, sessionEnded } from "../../lib/authSession";
import { queryKeys } from "../../lib/queryKeys";
import { currentLanguage, useT } from "../../i18n";
import { PosterWall } from "../../components/poster/PosterWall";
import { ActionButton, FormField, LoadingSpinner, Notice, PasswordField, TextInput } from "../../components/ui";
import styles from "./AuthScreen.module.css";

export function BootScreen() {
  const t = useT();
  return (
    <main aria-busy="true" className={styles.boot}>
      <LoadingSpinner delayed label={t("app.loading.plot")} />
    </main>
  );
}
export function ServiceErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <main className={styles.boot}>
      <section className={`${styles.panel} ${styles.serviceErrorPanel}`}>
        <h1>Plot</h1>
        <Notice state="error">{message}</Notice>
        <ActionButton variant="primary" onClick={onRetry} size="large" type="button">{t("app.retry")}</ActionButton>
      </section>
    </main>
  );
}

const EMPTY_AUTH_POSTERS: string[] = [];
const USERNAME_MAX_LENGTH = 150;
const EMAIL_MAX_LENGTH = 254;
const PASSWORD_MAX_LENGTH = 128;
const SECURITY_CODE_MAX_LENGTH = 32;
const PASSKEY_TIMEOUT_MS = 60_000;

/** Where to go once signed in: the page sign-in showed over, such as after the session ended there, or home
 * from the sign-in pages themselves. */
export function signedInPath() {
  const { pathname, search, hash } = window.location;
  return isAuthPath(pathname) ? "/" : `${pathname}${search}${hash}`;
}

export function AuthScreen() {
  const t = useT();
  const [showSessionEnded] = useState(sessionEnded);
  useEffect(() => { forgetSessionEnded(); }, []);
  const authPostersQuery = useQuery({
    queryKey: queryKeys.authPosters.public,
    queryFn: getAuthPosterManifest,
    staleTime: AUTH_POSTER_MANIFEST_CACHE_TTL_MS
  });
  const [mode, setMode] = useState<"login" | "register">(() => authModeFromLocation());
  const registrationOpen = authPostersQuery.data?.registration_open;
  const activeMode = mode === "register" && registrationOpen === true ? "register" : "login";
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [securityCode, setSecurityCode] = useState("");
  const passkeyAbortController = useRef<AbortController | null>(null);

  const finishLogin = () => {
    passkeyAbortController.current?.abort();
    passkeyAbortController.current = null;
    setPassword("");
    setSecurityCode("");
    completeAuthTransition(signedInPath());
  };

  const authMutation = useMutation({
    mutationFn: () => (activeMode === "login" ? loginUser(email, password) : register(username, email, password, currentLanguage())),
    onSuccess: (result) => {
      if ("requires_two_factor" in result) {
        setPassword("");
        setTwoFactorRequired(true);
        setSecurityCode("");
        return;
      }
      finishLogin();
    }
  });
  const twoFactorMutation = useMutation({
    mutationFn: () => completeTwoFactorLogin(securityCode),
    onSuccess: finishLogin
  });
  const passkeyMutation = useMutation({
    mutationFn: () => {
      passkeyAbortController.current?.abort();
      const controller = new AbortController();
      passkeyAbortController.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), PASSKEY_TIMEOUT_MS);
      return loginWithPasskey(controller.signal).finally(() => {
        window.clearTimeout(timeout);
        if (passkeyAbortController.current === controller) passkeyAbortController.current = null;
      });
    },
    onSuccess: finishLogin
  });

  const resetAuthState = (nextMode: "login" | "register") => {
    passkeyAbortController.current?.abort();
    passkeyAbortController.current = null;
    setMode(nextMode);
    setUsername("");
    setEmail("");
    setPassword("");
    setSecurityCode("");
    setTwoFactorRequired(false);
    authMutation.reset();
    twoFactorMutation.reset();
    passkeyMutation.reset();
  };
  const resetAuthStateRef = useRef(resetAuthState);
  resetAuthStateRef.current = resetAuthState;

  const cancelPasskey = () => {
    passkeyAbortController.current?.abort();
    passkeyAbortController.current = null;
    passkeyMutation.reset();
  };

  useEffect(() => {
    const syncMode = () => resetAuthStateRef.current(authModeFromLocation());
    window.addEventListener("popstate", syncMode);
    return () => {
      window.removeEventListener("popstate", syncMode);
      passkeyAbortController.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (mode === "register" && registrationOpen === false) navigateToAuth("login", true);
  }, [mode, registrationOpen]);

  const changeMode = (next: "login" | "register") => {
    navigateToAuth(next);
    resetAuthState(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (twoFactorRequired) twoFactorMutation.mutate();
    else {
      passkeyAbortController.current?.abort();
      passkeyAbortController.current = null;
      passkeyMutation.reset();
      authMutation.mutate();
    }
  };

  return (
    <main className={styles.screen}>
      <div aria-hidden="true" className={styles.backdrop}>
        <PosterWall className={styles.posterWall} columnCount={10} eagerCount={6} rowCount={6} sources={authPostersQuery.data?.posters ?? EMPTY_AUTH_POSTERS} />
      </div>
      <section className={styles.panel}>
        <div className={styles.title}>
          <h1>{twoFactorRequired ? t("auth.twoFactorTitle") : activeMode === "login" ? t("auth.login") : t("auth.register")}</h1>
          {twoFactorRequired && <p>{t("auth.twoFactorHint")}</p>}
        </div>
        {showSessionEnded && !twoFactorRequired && <Notice state="warning">{t("apiErrors.authentication_required")}</Notice>}

        <form className={styles.form} onSubmit={submit}>
          {twoFactorRequired ? (
            <FormField label={t("auth.code")}>{(controlId) =>
              <TextInput autoComplete="one-time-code" autoFocus id={controlId} maxLength={SECURITY_CODE_MAX_LENGTH} name="one-time-code" required value={securityCode} onChange={(event) => setSecurityCode(event.target.value)} />
            }
            </FormField>
          ) : <>
          {activeMode === "register" && (
            <FormField label={t("auth.username")}>{(controlId) =>
              <TextInput autoComplete="nickname" id={controlId} maxLength={USERNAME_MAX_LENGTH} name="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            }
            </FormField>
          )}
          <FormField label={t("auth.email")}>{(controlId) =>
            <TextInput autoComplete={activeMode === "login" ? "username webauthn" : "username"} id={controlId} inputMode="email" maxLength={EMAIL_MAX_LENGTH} name={activeMode === "login" ? "username" : "email"} required type={activeMode === "register" ? "email" : "text"} value={email} onChange={(event) => setEmail(event.target.value)} />
          }
          </FormField>
          <PasswordField
            autoComplete={activeMode === "login" ? "current-password" : "new-password"}
            key={activeMode}
            label={t("auth.password")}
            maxLength={PASSWORD_MAX_LENGTH}
            name="password"
            onChange={setPassword}
            value={password}
          />
          </>}

          {(twoFactorMutation.error || authMutation.error) && <Notice state="error">{(twoFactorMutation.error ?? authMutation.error)!.message}</Notice>}

          <ActionButton variant="primary" loading={authMutation.isPending || twoFactorMutation.isPending} loadingLabel={twoFactorRequired ? t("auth.confirming") : activeMode === "login" ? t("auth.loggingIn") : t("auth.registering")} size="large" type="submit">
            {twoFactorRequired ? t("auth.confirm") : activeMode === "login" ? t("auth.login") : t("auth.register")}
          </ActionButton>
        </form>

        {!twoFactorRequired && activeMode === "login" && <>
          <div className={styles.divider}><span>{t("auth.or")}</span></div>
          <ActionButton
            aria-busy={passkeyMutation.isPending || undefined}
            className={styles.passkeyButton}
            disabled={authMutation.isPending || twoFactorMutation.isPending}
            onClick={() => passkeyMutation.isPending ? cancelPasskey() : passkeyMutation.mutate()}
            size="large"
            type="button"
          >
            {passkeyMutation.isPending ? <><LoadingSpinner />{t("auth.passkeyCancel")}</> : <><FontAwesomeIcon icon={faKey} />{t("auth.passkeyLogin")}</>}
          </ActionButton>
          {passkeyMutation.error && <Notice state="error">{passkeyMutation.error.message}</Notice>}
        </>}

        {twoFactorRequired ? <p className={styles.modePrompt}><ActionButton onClick={() => { setTwoFactorRequired(false); twoFactorMutation.reset(); }} variant="text">{t("auth.backToPassword")}</ActionButton></p> : activeMode === "register" ? <p className={styles.modePrompt}>
          {t("auth.haveAccount")}
          <ActionButton disabled={authMutation.isPending || twoFactorMutation.isPending} onClick={() => changeMode("login")} variant="text">{t("auth.login")}</ActionButton>
        </p> : registrationOpen === true ? <p className={styles.modePrompt}>
          {t("auth.newHere")}
          <ActionButton disabled={authMutation.isPending || twoFactorMutation.isPending} onClick={() => changeMode("register")} variant="text">{t("auth.register")}</ActionButton>
        </p> : null}
      </section>
    </main>
  );
}
