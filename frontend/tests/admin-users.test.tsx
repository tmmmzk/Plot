import { ko } from "../src/i18n/ko";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";

import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ManagedUserDialog } from "../src/features/settings/admin/AdminUsers";
import type { ManagedUser, User } from "../src/types/auth";

const admin: User = { id: 1, username: "관리자", email: "admin@example.test", is_staff: true, is_superuser: true };
const member: ManagedUser = { id: 2, username: "회원", email: "member@example.test", avatar_data_url: "", role: "user", is_active: true, last_login: null };

// The dialog as the admin screen holds it: saving an account swaps in the saved user.
function open() {
  const onClose = vi.fn();
  const onUpdate = vi.fn();
  const onResetPassword = vi.fn();
  let save!: (saved: Partial<ManagedUser>) => void;
  function Screen() {
    const [target, setTarget] = useState(member);
    save = (saved) => setTarget((current) => ({ ...current, ...saved }));
    return (
      <DialogPresence>
        <ManagedUserDialog
          currentUser={admin} onClose={onClose} onOpenPassword={() => {}} onResetPassword={onResetPassword} onUpdate={onUpdate}
          passwordError={null} passwordPending={false} target={target} updateError={null} updatePending={false}
        />
      </DialogPresence>
    );
  }
  render(<Screen />);
  return { onClose, onUpdate, onResetPassword, save: (saved: Partial<ManagedUser>) => act(() => save(saved)) };
}
const active = () => screen.getByRole("switch", { name: "회원 계정 활성화" });
const field = (label: string) => screen.getByLabelText(label);
const type = async (label: string, value: string) => {
  await userEvent.clear(field(label));
  if (value) await userEvent.type(field(label), value);
};
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
// Asks to close: the warning says what would be lost, and keeping on editing leaves the dialog as it was.
async function closingQuestion() {
  await press("닫기");
  const question = screen.queryByText(ko.common.dialogFrame.discardTitle);
  if (!question) return null;
  const text = within(question.closest("[role=alertdialog], [role=dialog]") as HTMLElement).getByText(/변경은 저장되지 않습니다/).textContent;
  await press("계속 편집");
  return text;
}

describe("사용자 관리 창의 저장하지 않은 변경", () => {
  test("바꾼 것 없음 → 묻지 않고 닫힘", async () => {
    const { onClose } = open();
    expect(await closingQuestion()).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("활성화 끔 → 계정 설정 변경 확인", async () => {
    open();
    await userEvent.click(active());
    expect(await closingQuestion()).toBe("계정 설정 변경은 저장되지 않습니다.");
  });

  test("비밀번호 단계에서 입력 → 두 변경 모두 확인", async () => {
    open();
    await userEvent.click(active());
    await press("비밀번호 재설정");
    await type("새 비밀번호", "new-secret");
    expect(await closingQuestion()).toBe("계정 설정·비밀번호 재설정 변경은 저장되지 않습니다.");
  });

  test("단계를 오감 → 두 단계 입력 모두 유지", async () => {
    open();
    await userEvent.click(active());
    await press("비밀번호 재설정");
    await type("새 비밀번호", "new-secret");
    await press("사용자 관리로 돌아가기");
    expect(active()).not.toBeChecked();
    await press("비밀번호 재설정");
    expect(field("새 비밀번호")).toHaveValue("new-secret");
  });

  test("모두 되돌림 → 묻지 않음", async () => {
    open();
    await userEvent.click(active());
    await press("비밀번호 재설정");
    await type("새 비밀번호", "new-secret");
    await type("새 비밀번호", "");
    await press("사용자 관리로 돌아가기");
    await userEvent.click(active());
    expect(await closingQuestion()).toBeNull();
  });
});

describe("저장 뒤", () => {
  test("비밀번호 재설정 성공 + 계정 설정 변경 남음 → 닫지 않고 그 단계로, 비밀번호 입력은 비움", async () => {
    const { onClose, onResetPassword } = open();
    await userEvent.click(active());
    await press("비밀번호 재설정");
    await type("새 비밀번호", "new-secret");
    await type("새 비밀번호 확인", "new-secret");
    await type("현재 관리자 비밀번호", "admin-secret");
    await press("비밀번호 재설정");
    expect(onResetPassword).toHaveBeenCalledOnce();
    await act(async () => onResetPassword.mock.calls[0][3]());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "사용자 관리" })).toBeInTheDocument();
    expect(active()).not.toBeChecked();
    expect(await closingQuestion()).toBe("계정 설정 변경은 저장되지 않습니다.");
  });

  test("계정 설정 저장 성공 + 비밀번호 입력 남음 → 비밀번호 단계로", async () => {
    const { onClose, onUpdate, save } = open();
    await press("비밀번호 재설정");
    await type("새 비밀번호", "new-secret");
    await press("사용자 관리로 돌아가기");
    await userEvent.click(active());
    await type("현재 관리자 비밀번호", "admin-secret");
    await press("변경 저장");
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ current_password: "admin-secret", is_active: false }, expect.any(Function));
    save({ is_active: false });
    await act(async () => onUpdate.mock.calls[0][1]());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "회원 비밀번호 재설정" })).toBeInTheDocument();
    // The saved account setting is no longer a change.
    expect(await closingQuestion()).toBe("비밀번호 재설정 변경은 저장되지 않습니다.");
  });

  test("계정 설정 저장 성공 + 남은 입력 없음 → 닫힘", async () => {
    const { onClose, onUpdate, save } = open();
    await userEvent.click(active());
    await type("현재 관리자 비밀번호", "admin-secret");
    await press("변경 저장");
    save({ is_active: false });
    await act(async () => onUpdate.mock.calls[0][1]());
    expect(onClose).toHaveBeenCalledOnce();
  });
});
