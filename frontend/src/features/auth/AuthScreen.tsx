import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faKey } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  completeTwoFactorLogin,
  login as loginUser,
  loginWithPasskey,
  register
} from "../../api/auth";
import { getAuthPosterManifest } from "../../api/admin";
import { AUTH_POSTER_MANIFEST_CACHE_TTL_MS } from "../../lib/cache";
import { authModeFromLocation, navigateToAuth } from "../../app/routing";
import { completeAuthTransition } from "../../lib/authSession";
import { queryKeys } from "../../lib/queryKeys";
import { ActionButton, FormField, LoadingSpinner, Notice, PasswordField } from "../../components/ui";
import { cx } from "../../lib/cx";
import styles from "./AuthScreen.module.css";

export function BootScreen() {
  return (
    <main aria-busy="true" className={styles.boot}>
      <LoadingSpinner delayed label="Plot을 불러오는 중입니다" />
    </main>
  );
}
export function ServiceErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className={styles.boot}>
      <section className={`${styles.panel} ${styles.serviceErrorPanel}`}>
        <h1>Plot</h1>
        <Notice state="error">{message}</Notice>
        <ActionButton variant="primary" onClick={onRetry} size="large" type="button">다시 시도</ActionButton>
      </section>
    </main>
  );
}

const AUTH_POSTER_COLUMN_COUNT = 10;
const AUTH_POSTER_ROWS_PER_COLUMN = 6;
const AUTH_POSTER_HEIGHT_RATIO = 1.5;
const EMPTY_AUTH_POSTERS: string[] = [];
const USERNAME_MAX_LENGTH = 150;
const EMAIL_MAX_LENGTH = 254;
const PASSWORD_MAX_LENGTH = 128;
const SECURITY_CODE_MAX_LENGTH = 32;
const PASSKEY_TIMEOUT_MS = 60_000;

// Choose the row offset that keeps repeated posters as far apart as possible in the wall.
function posterRowStride(sourceCount: number) {
  if (sourceCount <= 1) return 1;

  let bestStride = 1;
  let bestNearestDistance = -1;
  for (let stride = 1; stride < sourceCount; stride += 1) {
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let rowOffset = -(AUTH_POSTER_ROWS_PER_COLUMN - 1); rowOffset < AUTH_POSTER_ROWS_PER_COLUMN; rowOffset += 1) {
      for (let columnOffset = -(AUTH_POSTER_COLUMN_COUNT - 1); columnOffset < AUTH_POSTER_COLUMN_COUNT; columnOffset += 1) {
        if ((!rowOffset && !columnOffset) || (columnOffset + rowOffset * stride) % sourceCount !== 0) continue;
        const distance = columnOffset ** 2 + (rowOffset * AUTH_POSTER_HEIGHT_RATIO) ** 2;
        nearestDistance = Math.min(nearestDistance, distance);
      }
    }
    if (nearestDistance > bestNearestDistance) {
      bestNearestDistance = nearestDistance;
      bestStride = stride;
    }
  }
  return bestStride;
}

function AuthPosterWall({ sources }: { sources: string[] }) {
  const uniqueSources = useMemo(() => [...new Set(sources)], [sources]);
  const columns = useMemo(() => {
    if (!uniqueSources.length) return [];
    const shuffled = [...uniqueSources];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    const rowStride = posterRowStride(shuffled.length);
    return Array.from({ length: AUTH_POSTER_COLUMN_COUNT }, (_, columnIndex) =>
      Array.from({ length: AUTH_POSTER_ROWS_PER_COLUMN }, (_, rowIndex) => {
        const src = shuffled[(columnIndex + rowIndex * rowStride) % shuffled.length];
        const eager = rowIndex === 0 && columnIndex < 6;
        return { eager, src };
      })
    );
  }, [uniqueSources]);

  return (
    <div
      aria-hidden="true"
      className={cx(styles.posterWall, !columns.length && styles.isEmpty, uniqueSources.length > 0 && uniqueSources.length < AUTH_POSTER_ROWS_PER_COLUMN && styles.isSparse)}
    >
      {columns.map((posters, columnIndex) => (
        <div className={styles.posterColumn} key={columnIndex}>
          <div className={styles.posterSet}>
            {posters.map(({ eager, src }, posterIndex) => (
              <span className={styles.posterTile} key={posterIndex}>
                <img
                  alt=""
                  decoding="async"
                  fetchPriority={eager ? "high" : "auto"}
                  loading={eager ? "eager" : "lazy"}
                  onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
                  src={src}
                />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AuthScreen() {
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
    completeAuthTransition("/");
  };

  const authMutation = useMutation({
    mutationFn: () => (activeMode === "login" ? loginUser(email, password) : register(username, email, password)),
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
        <AuthPosterWall sources={authPostersQuery.data?.posters ?? EMPTY_AUTH_POSTERS} />
      </div>
      <section className={styles.panel}>
        <div className={styles.title}>
          <h1>{twoFactorRequired ? "인증 코드" : activeMode === "login" ? "로그인" : "계정 만들기"}</h1>
          {twoFactorRequired && <p>인증 앱의 6자리 코드 또는 복구 코드를 입력해 주세요.</p>}
        </div>

        <form className={styles.form} onSubmit={submit}>
          {twoFactorRequired ? (
            <FormField label="인증 코드">{(controlId) =>
              <input autoComplete="one-time-code" autoFocus className="formControl" id={controlId} maxLength={SECURITY_CODE_MAX_LENGTH} name="one-time-code" required value={securityCode} onChange={(event) => setSecurityCode(event.target.value)} />
            }
            </FormField>
          ) : <>
          {activeMode === "register" && (
            <FormField label="사용자 이름">{(controlId) =>
              <input autoComplete="username" className="formControl" id={controlId} maxLength={USERNAME_MAX_LENGTH} name="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            }
            </FormField>
          )}
          <FormField label="이메일">{(controlId) =>
            <input autoComplete={activeMode === "login" ? "username webauthn" : "email"} className="formControl" id={controlId} inputMode="email" maxLength={EMAIL_MAX_LENGTH} name={activeMode === "login" ? "username" : "email"} required type={activeMode === "register" ? "email" : "text"} value={email} onChange={(event) => setEmail(event.target.value)} />
          }
          </FormField>
          <PasswordField
            autoComplete={activeMode === "login" ? "current-password" : "new-password"}
            key={activeMode}
            label="비밀번호"
            maxLength={PASSWORD_MAX_LENGTH}
            name="password"
            onChange={setPassword}
            value={password}
          />
          </>}

          {(twoFactorMutation.error || authMutation.error) && <Notice state="error">{(twoFactorMutation.error ?? authMutation.error)!.message}</Notice>}

          <ActionButton variant="primary" loading={authMutation.isPending || twoFactorMutation.isPending} loadingLabel={twoFactorRequired ? "확인 중" : activeMode === "login" ? "로그인 중" : "계정 만드는 중"} size="large" type="submit">
            {twoFactorRequired ? "확인" : activeMode === "login" ? "로그인" : "계정 만들기"}
          </ActionButton>
        </form>

        {!twoFactorRequired && activeMode === "login" && <>
          <div className={styles.divider}><span>또는</span></div>
          <ActionButton
            aria-busy={passkeyMutation.isPending || undefined}
            className={styles.passkeyButton}
            disabled={authMutation.isPending || twoFactorMutation.isPending}
            onClick={() => passkeyMutation.isPending ? cancelPasskey() : passkeyMutation.mutate()}
            size="large"
            type="button"
          >
            {passkeyMutation.isPending ? <><LoadingSpinner />패스키 인증 취소</> : <><FontAwesomeIcon icon={faKey} />패스키로 로그인</>}
          </ActionButton>
          {passkeyMutation.error && <Notice state="error">{passkeyMutation.error.message}</Notice>}
        </>}

        {twoFactorRequired ? <p className={styles.modePrompt}><button onClick={() => { setTwoFactorRequired(false); twoFactorMutation.reset(); }} type="button">비밀번호 로그인으로 돌아가기</button></p> : activeMode === "register" ? <p className={styles.modePrompt}>
          이미 계정이 있나요?
          <button disabled={authMutation.isPending || twoFactorMutation.isPending} onClick={() => changeMode("login")} type="button">로그인</button>
        </p> : registrationOpen === true ? <p className={styles.modePrompt}>
          처음이신가요?
          <button disabled={authMutation.isPending || twoFactorMutation.isPending} onClick={() => changeMode("register")} type="button">계정 만들기</button>
        </p> : null}
      </section>
    </main>
  );
}
