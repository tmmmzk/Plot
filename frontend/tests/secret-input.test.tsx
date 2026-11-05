import { ko } from "../src/i18n/ko";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";

import { SecretInput } from "../src/components/ui";

function StoredToken({ removable = true }: { removable?: boolean }) {
  const [value, setValue] = useState("");
  const [removed, setRemoved] = useState(false);
  return <SecretInput
    aria-label="토큰"
    onChange={(event) => setValue(event.target.value)}
    onRemove={removable ? () => setRemoved(true) : undefined}
    onRestore={removed ? () => setRemoved(false) : undefined}
    removed={removed}
    stored={!removed}
    value={value}
  />;
}

const field = () => screen.getByLabelText("토큰") as HTMLInputElement;
const button = (name: string) => screen.queryByRole("button", { name });

test("저장된 비밀 값 → 가려 보여주고, 지우면 저장할 때 삭제된다고 표시, 되돌리기 가능", () => {
  render(<StoredToken />);
  expect(field().placeholder).toBe("••••••••");

  fireEvent.click(button(ko.common.secretInput.removeStored)!);
  expect(field().placeholder).toBe(ko.common.secretInput.removedPlaceholder);

  fireEvent.click(button(ko.common.secretInput.undoRemove)!);
  expect(field().placeholder).toBe("••••••••");
});

test("새 값 입력 → 저장된 값을 어차피 바꾸니 지우기 버튼 숨김", () => {
  render(<StoredToken />);
  fireEvent.change(field(), { target: { value: "tk_new" } });
  expect(button(ko.common.secretInput.removeStored) === null).toBe(true);
});

test("지울 수 없는 비밀 값 → 버튼 없이 입력칸만", () => {
  render(<StoredToken removable={false} />);
  expect(button(ko.common.secretInput.removeStored) === null).toBe(true);
  expect(field().type).toBe("password");
  expect(field().autocomplete).toBe("off");
});
