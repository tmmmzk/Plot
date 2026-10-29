import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { loginWithPasskey } from "../src/api/auth";
import { ApiError, apiFetch } from "../src/api/client";
import { authenticateWithPasskey, signalAcceptedPasskeys } from "../src/lib/passkeys";

vi.mock("../src/api/client", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/api/client")>(), apiFetch: vi.fn() }));
vi.mock("../src/lib/passkeys", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/lib/passkeys")>(), authenticateWithPasskey: vi.fn() }));

const signalAllAcceptedCredentials = vi.fn(() => Promise.resolve());
const signalUnknownCredential = vi.fn(() => Promise.resolve());

beforeEach(() => {
  signalAllAcceptedCredentials.mockClear();
  signalUnknownCredential.mockClear();
  vi.stubGlobal("PublicKeyCredential", { signalAllAcceptedCredentials, signalUnknownCredential });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("패스키 신호", () => {
  test("남은 패스키 → 비밀번호 관리자에 목록 전달", () => {
    signalAcceptedPasskeys("plot.example.test", "user-handle", ["kept-passkey"]);
    expect(signalAllAcceptedCredentials).toHaveBeenCalledExactlyOnceWith({
      rpId: "plot.example.test",
      userId: "user-handle",
      allAcceptedCredentialIds: ["kept-passkey"]
    });
  });

  test("Signal API 없는 브라우저 → 조용히 건너뜀", () => {
    vi.stubGlobal("PublicKeyCredential", {});
    expect(() => signalAcceptedPasskeys("plot.example.test", "user-handle", [])).not.toThrow();
  });

  test("지워진 패스키로 로그인 → 그 패스키를 모른다고 알리고 오류는 그대로", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ rpId: "plot.example.test", challenge: "challenge" })
      .mockRejectedValueOnce(Object.assign(new ApiError("등록된 패스키를 찾을 수 없습니다", 401), { code: "unknown_passkey" }));
    vi.mocked(authenticateWithPasskey).mockResolvedValue({ id: "deleted-passkey", rawId: "deleted-passkey" });

    await expect(loginWithPasskey()).rejects.toThrow("등록된 패스키를 찾을 수 없습니다");
    expect(signalUnknownCredential).toHaveBeenCalledExactlyOnceWith({ rpId: "plot.example.test", credentialId: "deleted-passkey" });
  });

  test("다른 이유로 로그인 실패 → 알리지 않음", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ rpId: "plot.example.test", challenge: "challenge" })
      .mockRejectedValueOnce(new ApiError("패스키를 확인하지 못했습니다", 401));
    vi.mocked(authenticateWithPasskey).mockResolvedValue({ id: "kept-passkey", rawId: "kept-passkey" });

    await expect(loginWithPasskey()).rejects.toThrow();
    expect(signalUnknownCredential).not.toHaveBeenCalled();
  });
});
