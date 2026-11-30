import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getAuthPosterManifest } from "../src/api/admin";
import { completeTwoFactorLogin, login, loginWithPasskey, logout, register } from "../src/api/auth";
import { SidebarProfile } from "../src/components/layout/AppChrome";
import { AuthScreen } from "../src/features/auth/AuthScreen";
import { completeAuthTransition, forgetSessionEnded, sessionEnded } from "../src/lib/authSession";
import { ko } from "../src/i18n/ko";
import type { User } from "../src/types/auth";

vi.mock("../src/api/auth");
vi.mock("../src/api/admin", () => ({ getAuthPosterManifest: vi.fn() }));
// Starting a new document is the session module's own test; here it is only where each screen goes.
vi.mock("../src/lib/authSession", () => ({ completeAuthTransition: vi.fn(), sessionEnded: vi.fn(() => false), forgetSessionEnded: vi.fn() }));

const user: User = { id: 2, username: "새 사용자", email: "new@example.test", is_staff: false, is_superuser: false };

function show(screenElement: ReactNode) {
  render(<QueryClientProvider client={new QueryClient()}>{screenElement}</QueryClientProvider>);
}
async function signIn() {
  await userEvent.type(screen.getByLabelText(ko.auth.email), "new@example.test");
  await userEvent.type(screen.getByLabelText(ko.auth.password), "test-password");
  await userEvent.click(screen.getByRole("button", { name: ko.auth.login }));
}

beforeEach(() => {
  vi.mocked(completeAuthTransition).mockReset();
  vi.mocked(getAuthPosterManifest).mockResolvedValue({ posters: [], registration_open: true });
});

describe("로그인 화면", () => {
  test("로그인 → 홈으로 새 문서", async () => {
    vi.mocked(login).mockResolvedValue(user);
    show(<AuthScreen />);
    await signIn();
    await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/"));
  });

  test("세션이 끝난 화면 위의 로그인 → 이유 안내, 로그인하면 보던 화면으로", async () => {
    vi.mocked(sessionEnded).mockReturnValueOnce(true);
    vi.mocked(login).mockResolvedValue(user);
    window.history.replaceState({}, "", "/library/5?sort=title");
    try {
      show(<AuthScreen />);
      expect(screen.getByText(ko.apiErrors.authentication_required)).toBeInTheDocument();
      expect(forgetSessionEnded).toHaveBeenCalled();
      await signIn();
      await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/library/5?sort=title"));
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  test("로그인 주소에서 로그인 → 홈으로, 안내 없음", async () => {
    vi.mocked(login).mockResolvedValue(user);
    window.history.replaceState({}, "", "/login");
    try {
      show(<AuthScreen />);
      expect(screen.queryByText(ko.apiErrors.authentication_required)).not.toBeInTheDocument();
      await signIn();
      await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/"));
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  test("2단계 인증 필요 → 이동하지 않고 인증 코드 요청", async () => {
    vi.mocked(login).mockResolvedValue({ requires_two_factor: true });
    show(<AuthScreen />);
    await signIn();
    expect(await screen.findByLabelText(ko.auth.code)).toBeInTheDocument();
    expect(completeAuthTransition).not.toHaveBeenCalled();
  });

  test("인증 코드 확인 → 홈으로 새 문서", async () => {
    vi.mocked(login).mockResolvedValue({ requires_two_factor: true });
    vi.mocked(completeTwoFactorLogin).mockResolvedValue({ ...user, used_recovery_code: false });
    show(<AuthScreen />);
    await signIn();
    await userEvent.type(await screen.findByLabelText(ko.auth.code), "123456");
    await userEvent.click(screen.getByRole("button", { name: ko.auth.confirm }));
    await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/"));
  });

  test("패스키 로그인 → 홈으로 새 문서", async () => {
    vi.mocked(loginWithPasskey).mockResolvedValue(user);
    show(<AuthScreen />);
    await userEvent.click(screen.getByRole("button", { name: ko.auth.passkeyLogin }));
    await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/"));
  });

  test("계정 만들기 → 홈으로 새 문서", async () => {
    vi.mocked(register).mockResolvedValue(user);
    show(<AuthScreen />);
    await userEvent.click(await screen.findByRole("button", { name: ko.auth.register }));
    await userEvent.type(screen.getByLabelText(ko.auth.username), "새 사용자");
    await userEvent.type(screen.getByLabelText(ko.auth.email), "new@example.test");
    await userEvent.type(screen.getByLabelText(ko.auth.password), "test-password");
    await userEvent.click(screen.getByRole("button", { name: ko.auth.register }));
    await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/"));
    // The new account starts in the language the sign-up screen showed.
    expect(register).toHaveBeenCalledExactlyOnceWith("새 사용자", "new@example.test", "test-password", "ko");
  });
});

test("로그아웃 → 로그인 화면으로 새 문서", async () => {
  vi.mocked(logout).mockResolvedValue({ ok: true });
  show(<SidebarProfile avatar="" username="사용자" />);
  await userEvent.click(screen.getByRole("button", { name: ko.app.account.menu.replace("{username}", "사용자") }));
  await userEvent.click(await screen.findByRole("button", { name: ko.app.account.logout }));
  await waitFor(() => expect(completeAuthTransition).toHaveBeenCalledExactlyOnceWith("/login"));
});

test("계정 메뉴에서 Esc → 메뉴를 닫고 계정 버튼으로 포커스", async () => {
  show(<SidebarProfile avatar="" username="사용자" />);
  const trigger = screen.getByRole("button", { name: ko.app.account.menu.replace("{username}", "사용자") });
  await userEvent.click(trigger);
  await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "true"));
  (await screen.findByRole("button", { name: ko.app.account.logout })).focus();
  await userEvent.keyboard("{Escape}");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toHaveFocus();
});
