import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleNotch, faKey } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  completeTwoFactorLogin,
  login as loginUser,
  loginWithPasskey,
  register
} from "./api";
import { authModeFromLocation, navigateToAuth } from "./routing";
import type { User } from "./types";
import { ActionButton, FormField, Notice } from "./ui";

export function BootScreen() {
  return (
    <main className="bootScreen">
      <FontAwesomeIcon icon={faCircleNotch} spin />
    </main>
  );
}
export function ServiceErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="bootScreen">
      <section className="authPanel serviceErrorPanel">
        <h1>Plot</h1>
        <Notice state="error">{message}</Notice>
        <ActionButton className="primaryButton" onClick={onRetry} size="large" type="button">다시 시도</ActionButton>
      </section>
    </main>
  );
}

const authPosterSources = Array.from(
  { length: 33 },
  (_, index) => `/assets/auth-posters/poster-${String(index + 1).padStart(2, "0")}.webp`
);

const shuffledAuthPosterSources = [...authPosterSources];

for (let index = shuffledAuthPosterSources.length - 1; index > 0; index -= 1) {
  const swapIndex = Math.floor(Math.random() * (index + 1));
  [shuffledAuthPosterSources[index], shuffledAuthPosterSources[swapIndex]] = [
    shuffledAuthPosterSources[swapIndex],
    shuffledAuthPosterSources[index]
  ];
}

const authPosterColumns = Array.from({ length: 10 }, (_, columnIndex) =>
  Array.from(
    { length: 6 },
    (_, rowIndex) => shuffledAuthPosterSources[(columnIndex + rowIndex * 10) % shuffledAuthPosterSources.length]
  )
);

function AuthPosterWall() {
  return (
    <div aria-hidden="true" className="authPosterWall">
      {authPosterColumns.map((posters, columnIndex) => (
        <div className="authPosterColumn" key={columnIndex}>
          <div className="authPosterSet">
            {posters.map((src, posterIndex) => (
              <span className="authPosterTile" key={posterIndex}>
                <img alt="" decoding="async" src={src} />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AuthScreen() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">(() => authModeFromLocation());
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [securityCode, setSecurityCode] = useState("");

  const finishLogin = (user: User) => {
    navigateToAuth("login", true);
    window.history.replaceState({ screen: { kind: "home" } }, "", "/");
    queryClient.setQueryData(["me"], user);
  };

  const authMutation = useMutation({
    mutationFn: () => (mode === "login" ? loginUser(email, password) : register(username, email, password)),
    onSuccess: (result) => {
      if ("requires_two_factor" in result) {
        setTwoFactorRequired(true);
        setSecurityCode("");
        return;
      }
      finishLogin(result);
    }
  });
  const twoFactorMutation = useMutation({
    mutationFn: () => completeTwoFactorLogin(securityCode),
    onSuccess: finishLogin
  });
  const passkeyMutation = useMutation({ mutationFn: loginWithPasskey, onSuccess: finishLogin });

  useEffect(() => {
    const syncMode = () => setMode(authModeFromLocation());
    window.addEventListener("popstate", syncMode);
    return () => window.removeEventListener("popstate", syncMode);
  }, []);

  const changeMode = (next: "login" | "register") => {
    setMode(next);
    navigateToAuth(next);
    authMutation.reset();
    passkeyMutation.reset();
    setTwoFactorRequired(false);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (twoFactorRequired) twoFactorMutation.mutate();
    else authMutation.mutate();
  };

  return (
    <main className="authScreen">
      <AuthPosterWall />
      <section className="authPanel">
        <div className="authTitle">
          <h1>{twoFactorRequired ? "인증 코드" : mode === "login" ? "로그인" : "계정 만들기"}</h1>
          {twoFactorRequired && <p>인증 앱의 6자리 코드 또는 복구 코드를 입력해 주세요.</p>}
        </div>

        <form className="formStack" onSubmit={submit}>
          {twoFactorRequired ? (
            <FormField label="인증 코드">{(controlId) =>
              <input autoComplete="one-time-code" autoFocus className="formControl" id={controlId} name="one-time-code" required value={securityCode} onChange={(event) => setSecurityCode(event.target.value)} />
            }
            </FormField>
          ) : <>
          {mode === "register" && (
            <FormField label="사용자 이름">{(controlId) =>
              <input autoComplete="username" className="formControl" id={controlId} name="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            }
            </FormField>
          )}
          <FormField label="이메일">{(controlId) =>
            <input autoComplete={mode === "login" ? "username webauthn" : "email"} className="formControl" id={controlId} inputMode="email" name={mode === "login" ? "username" : "email"} required type={mode === "register" ? "email" : "text"} value={email} onChange={(event) => setEmail(event.target.value)} />
          }
          </FormField>
          <FormField label="비밀번호">{(controlId) =>
            <input
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              className="formControl"
              id={controlId}
              name="password"
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          }
          </FormField>
          </>}

          {(twoFactorMutation.error || authMutation.error) && <Notice state="error">{(twoFactorMutation.error ?? authMutation.error)!.message}</Notice>}

          <ActionButton className="primaryButton" disabled={authMutation.isPending || twoFactorMutation.isPending} size="large" type="submit">
            {twoFactorRequired ? "확인" : mode === "login" ? "로그인" : "계정 만들기"}
          </ActionButton>
        </form>

        {!twoFactorRequired && mode === "login" && <>
          <div className="authDivider"><span>또는</span></div>
          <ActionButton className="passkeyLoginButton" disabled={passkeyMutation.isPending} onClick={() => passkeyMutation.mutate()} size="large" type="button"><FontAwesomeIcon icon={faKey} />패스키로 로그인</ActionButton>
          {passkeyMutation.error && <Notice state="error">{passkeyMutation.error.message}</Notice>}
        </>}

        {twoFactorRequired ? <p className="authModePrompt"><button onClick={() => { setTwoFactorRequired(false); twoFactorMutation.reset(); }} type="button">비밀번호 로그인으로 돌아가기</button></p> : <p className="authModePrompt">
          {mode === "login" ? "처음이신가요?" : "이미 계정이 있나요?"}
          <button onClick={() => changeMode(mode === "login" ? "register" : "login")} type="button">
            {mode === "login" ? "계정 만들기" : "로그인"}
          </button>
        </p>}
      </section>
    </main>
  );
}
