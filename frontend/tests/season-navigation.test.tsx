import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { SeasonNavigation } from "../src/features/detail/SeasonNavigation";
import { SeasonRail } from "../src/features/detail/StructureContent";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { StructureGroup } from "../src/types/library";

const group = (number: number, title = "공급자 시즌명"): StructureGroup => ({
  id: String(number), number, title, description: "", poster_url: "", item_count: 8
});

test("공급자 제목과 무관하게 번호순으로 선택하고, 빠진 번호는 건너뛰어 이동", async () => {
  const onChange = vi.fn();
  render(<SeasonNavigation groups={[group(3, "2기: 다른 이야기"), group(0), group(1)]} season="1" onChange={onChange} />);
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["시즌 0", "시즌 1", "시즌 3"]);
  await userEvent.click(screen.getByRole("button", { name: "다음 시즌" }));
  expect(onChange).toHaveBeenLastCalledWith("3");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "시즌 선택" }), "0");
  expect(onChange).toHaveBeenLastCalledWith("0");
});

test.each([
  ["0", true, false],
  ["3", false, true]
])("목록의 양 끝 시즌 %s → 이동할 방향만 활성화", (season, previousDisabled, nextDisabled) => {
  render(<SeasonNavigation groups={[group(0), group(3)]} season={season} onChange={vi.fn()} />);
  expect(screen.getByRole("button", { name: "이전 시즌" }).hasAttribute("disabled")).toBe(previousDisabled);
  expect(screen.getByRole("button", { name: "다음 시즌" }).hasAttribute("disabled")).toBe(nextDisabled);
});

test("아직 시즌 목록 없음 → 요청한 번호를 보이고 전환은 비활성화", () => {
  render(<SeasonNavigation groups={[]} season="2" onChange={vi.fn()} />);
  expect(screen.getByRole("option", { name: "시즌 2" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "시즌 선택" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "이전 시즌" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "다음 시즌" })).toBeDisabled();
});

test("시즌 레일의 이름이 작품명과 같음 → 카드에는 공급자 번호를 표시", async () => {
  const onOpen = vi.fn();
  render(<SeasonRail groups={[group(2, "가상 작품명")]} posterUrl="" preferences={defaultPreferences} onOpen={onOpen} />);
  await userEvent.click(screen.getByRole("button", { name: "시즌 2: 8개 에피소드" }));
  expect(onOpen).toHaveBeenCalledWith("2");
  expect(screen.queryByText("가상 작품명")).not.toBeInTheDocument();
});
