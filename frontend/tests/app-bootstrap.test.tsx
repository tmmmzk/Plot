import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../src/api/client";
import App from "../src/app/App";
import { useAppBootstrap } from "../src/app/useAppData";
import { ko } from "../src/i18n/ko";

vi.mock("../src/app/useAppData", () => ({ useAppBootstrap: vi.fn(), useAuthenticatedAppData: vi.fn() }));
vi.mock("../src/lib/theme", () => ({ useTheme: () => {} }));
// The sign-in screen has its own tests; here it only shows that App chose it.
vi.mock("../src/features/auth/AuthScreen", async (original) => ({
  ...await original<typeof import("../src/features/auth/AuthScreen")>(),
  AuthScreen: () => <p>로그인 화면</p>
}));

const refetch = vi.fn();
const location = { reload: vi.fn() };
// What the bootstrap query holds after failing: an older user's data may still be in the cache.
function failed(error: Error) {
  vi.mocked(useAppBootstrap).mockReturnValue({ data: { user: { id: 1 } }, error, isPending: false, isFetching: false, refetch } as unknown as ReturnType<typeof useAppBootstrap>);
  render(<App />);
}
const refused = (status: number, code?: string, outdated = false) => Object.assign(new ApiError("새 버전이 배포되었습니다", status), { code, outdated });

afterEach(() => {
  vi.unstubAllGlobals();
  refetch.mockReset();
  location.reload.mockReset();
});

describe("앱 시작", () => {
  test("401 → 남은 계정 데이터 대신 로그인 화면", () => {
    failed(refused(401));
    expect(screen.getByText("로그인 화면")).toBeInTheDocument();
  });

  // The client marks a contract mismatch and a code this page does not know alike.
  test("옛 버전 페이지 + 다시 시도 → 새로고침", async () => {
    vi.stubGlobal("location", location);
    failed(refused(409, "contract_mismatch", true));
    await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
    expect(location.reload).toHaveBeenCalledOnce();
    expect(refetch).not.toHaveBeenCalled();
  });

  test("서버 오류 + 다시 시도 → 같은 요청 다시", async () => {
    vi.stubGlobal("location", location);
    failed(refused(503));
    await userEvent.click(screen.getByRole("button", { name: ko.app.retry }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(location.reload).not.toHaveBeenCalled();
  });
});
