import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { updateTracking } from "../src/api/library";
import { PersonalScoreCard } from "../src/features/detail/PersonalScoreCard";
import type { TrackingChange, TrackingRecord } from "../src/types/library";
import { findOpenPopover } from "./popover";

vi.mock("../src/api/library", () => ({ updateTracking: vi.fn() }));

// The latest record of a film watched once and scored 7.
const watched: TrackingRecord = {
  id: 4, status: "completed", score: 7, last_score: 7, notes: "", created_at: "", updated_at: "",
  scope: { kind: "work", playthrough: 1, season_number: null, parent_id: null, season: null, counts_seasons: false },
  progress: { value: 1, total: 1, unit: "item" }, dates: { started: null, finished: null }
};
const change: TrackingChange = { media_id: 2, entry_id: 4, trackings: [], library: [], synced_season_count: 0 };

beforeEach(() => {
  vi.mocked(updateTracking).mockResolvedValue(change);
});

async function openCard(record: TrackingRecord = watched) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalScoreCard record={record} />
    </QueryClientProvider>
  );
  const card = screen.getByRole("button", { name: new RegExp(ko.detail.rating.personal) });
  await userEvent.click(card);
  await findOpenPopover(ko.detail.rating.choose);
  const stars = screen.getByRole("slider", { name: ko.detail.rating.personal });
  // Ten stars across 200px: each half star is 10px wide.
  vi.spyOn(stars, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 0, width: 200, height: 24 }));
  return { card, stars };
}

/** The card opened, with a button beside it that counts its presses. */
async function openBesideButton() {
  const pressedBehind = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalScoreCard record={watched} />
      <button type="button" onClick={pressedBehind}>기록 편집</button>
    </QueryClientProvider>
  );
  const card = screen.getByRole("button", { name: new RegExp(ko.detail.rating.personal) });
  await userEvent.click(card);
  await findOpenPopover(ko.detail.rating.choose);
  return { card, outside: screen.getByRole("button", { name: "기록 편집" }), pressedBehind };
}

const press = (stars: HTMLElement, clientX: number, button = 0) => fireEvent.pointerDown(stars, { clientX, button, pointerId: 1 });

describe("내 평점 팝오버", () => {
  test("별 누르기 → 고르기만 하고 저장 안 함", async () => {
    const { card, stars } = await openCard();
    press(stars, 170);
    press(stars, 95);
    expect(stars).toHaveAttribute("aria-valuetext", t("detail.rating.value", { score: "5.0" }));
    expect(card).toHaveTextContent("5.0 / 10");
    expect(card).toHaveAttribute("aria-expanded", "true");
    expect(updateTracking).not.toHaveBeenCalled();
  });

  test("고른 뒤 저장 → 한 번 저장하고 닫힘", async () => {
    const { card, stars } = await openCard();
    press(stars, 170);
    press(stars, 95);
    await userEvent.click(screen.getByRole("button", { name: ko.detail.rating.save }));
    await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
    expect(updateTracking).toHaveBeenCalledExactlyOnceWith(4, { score: 5 });
  });

  test("방향키 + Enter → 반 칸씩 고르고 저장", async () => {
    const { card } = await openCard();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{Enter}");
    await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
    expect(updateTracking).toHaveBeenCalledExactlyOnceWith(4, { score: 8 });
  });

  test("지금과 같은 점수 저장 → 요청 없이 닫힘", async () => {
    const { card, stars } = await openCard();
    press(stars, 135);
    await userEvent.click(screen.getByRole("button", { name: ko.detail.rating.save }));
    expect(card).toHaveAttribute("aria-expanded", "false");
    expect(updateTracking).not.toHaveBeenCalled();
  });

  test("Esc → 고른 점수 버리고 닫힘", async () => {
    const { card, stars } = await openCard();
    press(stars, 95);
    await userEvent.keyboard("{Escape}");
    expect(card).toHaveAttribute("aria-expanded", "false");
    expect(updateTracking).not.toHaveBeenCalled();
  });

  test("점수 없음 → 저장 버튼은 고르기 전까지 꺼져 있고 지우기 없음", async () => {
    const { stars } = await openCard({ ...watched, score: null, last_score: null });
    const save = screen.getByRole("button", { name: ko.detail.rating.save });
    expect(save).toBeDisabled();
    expect(screen.queryByRole("button", { name: ko.detail.rating.clear })).not.toBeInTheDocument();
    press(stars, 95);
    expect(save).toBeEnabled();
  });

  test("다시 보는 중, 이번 회차 점수 없음 → 지난 점수에서 시작하고 고른 점수는 이번 회차에 저장", async () => {
    const { card, stars } = await openCard({ ...watched, score: null, last_score: 7 });
    expect(card).toHaveTextContent("7.0 / 10");
    expect(stars).toHaveAttribute("aria-valuetext", t("detail.rating.value", { score: "7.0" }));
    expect(screen.queryByRole("button", { name: ko.detail.rating.clear })).not.toBeInTheDocument();
    press(stars, 95);
    await userEvent.click(screen.getByRole("button", { name: ko.detail.rating.save }));
    await waitFor(() => expect(updateTracking).toHaveBeenCalledExactlyOnceWith(4, { score: 5 }));
  });

  test("고른 점수 없이 지우기 → 점수 비움", async () => {
    await openCard();
    expect(screen.queryByRole("button", { name: ko.detail.rating.save })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: ko.detail.rating.clear }));
    await waitFor(() => expect(updateTracking).toHaveBeenCalledExactlyOnceWith(4, { score: null }));
  });

  test("열린 채 바깥 버튼 누름 → 닫기만 하고 그 버튼은 안 눌림, 다음엔 눌림", async () => {
    const { card, pressedBehind } = await openBesideButton();
    await userEvent.click(screen.getByRole("button", { name: "기록 편집" }));
    await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
    expect(pressedBehind).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "기록 편집" }));
    expect(pressedBehind).toHaveBeenCalledOnce();
  });

  test("바깥을 오른쪽 버튼으로 눌러 닫음 → 다음 클릭은 그대로 눌림", async () => {
    const { card, outside, pressedBehind } = await openBesideButton();
    fireEvent.pointerDown(outside, { button: 2, pointerId: 1 });
    await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
    await userEvent.click(outside);
    expect(pressedBehind).toHaveBeenCalledOnce();
  });

  test("바깥을 누르고 클릭 없이 뗌(끌기) → 다음 클릭은 그대로 눌림", async () => {
    const { card, outside, pressedBehind } = await openBesideButton();
    fireEvent.pointerDown(outside, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(document.body, { button: 0, pointerId: 1 });
    await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    await userEvent.click(outside);
    expect(pressedBehind).toHaveBeenCalledOnce();
  });

  test("바깥을 터치해 스크롤(터치 취소) → 열린 채 유지", async () => {
    const { card, outside } = await openBesideButton();
    fireEvent.pointerDown(outside, { button: 0, pointerId: 2, pointerType: "touch" });
    fireEvent.pointerCancel(outside, { pointerId: 2, pointerType: "touch" });
    expect(card).toHaveAttribute("aria-expanded", "true");
  });

  test("바깥을 탭 → 닫기만 하고 그 버튼은 안 눌림, 다음엔 눌림", async () => {
    const { card, outside, pressedBehind } = await openBesideButton();
    fireEvent.pointerDown(outside, { button: 0, pointerId: 2, pointerType: "touch" });
    expect(card).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerUp(outside, { button: 0, pointerId: 2, pointerType: "touch" });
    fireEvent.click(outside);
    await waitFor(() => expect(card).toHaveAttribute("aria-expanded", "false"));
    expect(pressedBehind).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 150));
    await userEvent.click(outside);
    expect(pressedBehind).toHaveBeenCalledOnce();
  });

  test("닫히는 동안 → 팝오버는 inert", async () => {
    const { card } = await openCard();
    const popover = screen.getByRole("dialog", { name: ko.detail.rating.choose });
    expect(popover).not.toHaveAttribute("inert");
    await userEvent.keyboard("{Escape}");
    expect(card).toHaveAttribute("aria-expanded", "false");
    // jsdom runs no transition, so the popover stays as it is mid-close.
    expect(popover).toHaveAttribute("inert");
  });

  test("오른쪽 버튼 → 점수 안 고름", async () => {
    const { stars } = await openCard();
    press(stars, 95, 2);
    expect(stars).toHaveAttribute("aria-valuetext", t("detail.rating.value", { score: "7.0" }));
    expect(screen.queryByRole("button", { name: ko.detail.rating.save })).not.toBeInTheDocument();
  });
});
