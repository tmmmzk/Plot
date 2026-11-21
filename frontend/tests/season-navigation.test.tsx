import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { SeasonNavigation } from "../src/features/detail/SeasonNavigation";
import { SeasonRail } from "../src/features/detail/StructureContent";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { StructureGroup } from "../src/types/library";
import { findOpenPopover } from "./popover";

const workTitles = ["가상 작품", null];
const group = (number: number, title = `시즌 ${number}`): StructureGroup => ({
  id: String(number), number, title, description: "", poster_url: "", item_count: 8
});

test("시즌 목록을 번호순으로 열고 선택하면 해당 시즌으로 전환", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<SeasonNavigation groups={[group(3, "2기: 다른 이야기"), group(0, "스페셜"), group(1)]} season="1" onChange={onChange} workTitles={workTitles} />);
  await user.click(screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: 1 }) }) }));
  const menu = await findOpenPopover(ko.detail.season.select);
  // Only the third season's name says more than its number.
  expect(within(menu).getAllByRole("button").map((option) => option.textContent)).toEqual([ko.media.seasons.special, t("media.seasons.number", { number: "1" }), `${t("media.seasons.number", { number: 3 })}2기: 다른 이야기`]);
  expect(within(menu).getByRole("button", { name: t("media.seasons.number", { number: "1" }) })).toHaveFocus();
  await user.click(within(menu).getByRole("button", { name: `${t("media.seasons.number", { number: 3 })}, 2기: 다른 이야기` }));
  expect(onChange).toHaveBeenCalledWith("3");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("목록의 키보드 이동과 Escape 닫기 → 트리거로 포커스 복귀", async () => {
  const user = userEvent.setup();
  render(<SeasonNavigation groups={[group(0), group(1), group(3)]} season="1" onChange={vi.fn()} workTitles={workTitles} />);
  const trigger = screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: 1 }) }) });
  await user.click(trigger);
  const menu = await findOpenPopover(ko.detail.season.select);
  await user.keyboard("{ArrowDown}");
  expect(within(menu).getByRole("button", { name: t("media.seasons.number", { number: "3" }) })).toHaveFocus();
  await user.keyboard("{Home}");
  expect(within(menu).getByRole("button", { name: ko.media.seasons.special })).toHaveFocus();
  await user.keyboard("{End}{ArrowUp}");
  expect(within(menu).getByRole("button", { name: t("media.seasons.number", { number: "1" }) })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("현재 시즌 선택은 이동 없이 닫히고, 바깥 클릭도 목록을 닫음", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<><SeasonNavigation groups={[group(1), group(2)]} season="1" onChange={onChange} workTitles={workTitles} /><button>바깥</button></>);
  const trigger = screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: 1 }) }) });
  await user.click(trigger);
  await user.click(within(await findOpenPopover()).getByRole("button", { name: t("media.seasons.number", { number: "1" }) }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(trigger);
  await findOpenPopover();
  await user.click(screen.getByRole("button", { name: "바깥" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test.each([{ groups: [] }, { groups: [group(2)] }])("전환할 다른 시즌이 없음 → 번호만 보이고 목록은 열리지 않음", async ({ groups }) => {
  render(<SeasonNavigation groups={groups} season="2" onChange={vi.fn()} workTitles={workTitles} />);
  const trigger = screen.getByRole("button", { name: t("detail.season.selection", { label: t("media.seasons.number", { number: 2 }) }) });
  expect(trigger).toBeDisabled();
  await userEvent.click(trigger);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("시즌 레일 → 작품명 그대로인 이름은 번호만, 다른 이름은 번호 옆에 그대로", async () => {
  const onOpen = vi.fn();
  render(<SeasonRail groups={[group(1, "가상 작품"), group(2), group(3, "시즌 03 : 세 번째 이야기")]}
    posterUrl="" preferences={defaultPreferences} workTitles={workTitles} onOpen={onOpen} />);
  await userEvent.click(screen.getByRole("button", { name: `${t("media.seasons.number", { number: 2 })}: ${t("detail.structure.episodeCount", { count: 8 })}` }));
  expect(onOpen).toHaveBeenCalledWith("2");
  expect(screen.getByRole("button", { name: `${t("media.seasons.number", { number: 1 })}: ${t("detail.structure.episodeCount", { count: 8 })}` })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: `${t("media.seasons.number", { number: 3 })} · 시즌 03 : 세 번째 이야기: ${t("detail.structure.episodeCount", { count: 8 })}` })).toBeInTheDocument();
});
