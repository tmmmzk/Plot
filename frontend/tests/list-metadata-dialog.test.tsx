import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ListMetadataDialog } from "../src/features/lists/ListMetadataDialog";
import { describeUnsavedListMetadata, unsavedListMetadataFields, type ListCoverUpdate } from "../src/features/lists/listMetadataChanges";
import type { MediaList } from "../src/types/lists";

// Placing the cover draws on a canvas; the dialog only needs where it is moved to.
vi.mock("../src/components/artwork/ArtworkFocusStage", () => ({
  ArtworkFocusStage: ({ onCancel, onFocusChange }: { onCancel: () => void; onFocusChange: (focus: { x: number; y: number }) => void }) => <div>
    <button onClick={() => onFocusChange({ x: 0.5, y: 0.5 })} type="button">제자리</button>
    <button onClick={() => onFocusChange({ x: 0.2, y: 0.5 })} type="button">왼쪽으로</button>
    <button onClick={onCancel} type="button">위치 취소</button>
  </div>
}));

const keep: ListCoverUpdate = { kind: "keep" };
const draft = (title: string, description = "", extra: Partial<{ cover: ListCoverUpdate; pendingCover: boolean }> = {}) =>
  ({ title, description, cover: keep, pendingCover: false, ...extra });
const saved = { title: "주말에 볼 것", description: "토요일 밤" };

describe("리스트 정보의 저장하지 않은 변경", () => {
  test.each<[string, Parameters<typeof unsavedListMetadataFields>[0], ReturnType<typeof draft>, string[]]>([
    ["빈 새 리스트", undefined, draft("  ", " "), []],
    ["새 리스트에 제목", undefined, draft("주말"), ["title"]],
    ["앞뒤 공백만 다름", saved, draft("주말에 볼 것 ", "토요일 밤"), []],
    ["제목과 설명 바꿈", saved, draft("주말", "일요일"), ["title", "description"]],
    ["표지 지움", saved, draft("주말에 볼 것", "토요일 밤", { cover: { kind: "remove" } }), ["cover"]],
    // A new cover being placed, or an existing one being moved, is input that closing would lose.
    ["표지 위치를 정하는 중", saved, draft("주말에 볼 것", "토요일 밤", { pendingCover: true }), ["cover"]],
    // After a partial save the details are stored; only the cover is still unsaved.
    ["일부 저장 뒤 표지만 남음", { title: "새 제목", description: "토요일 밤" }, draft("새 제목", "토요일 밤", { cover: { kind: "remove" } }), ["cover"]]
  ])("%s → %j", (_, last, edited, fields) => {
    expect(unsavedListMetadataFields(last, edited)).toEqual(fields);
  });

  test.each<[Parameters<typeof describeUnsavedListMetadata>[1], boolean, string]>([
    [["title"], true, ko.lists.metadata.unsavedNew],
    [["title", "cover"], false, t("lists.metadata.unsaved", { fields: `${ko.lists.metadata.title}·${ko.lists.metadata.cover}` })]
  ])("안내 %j(새 리스트 %s) → %s", (fields, creating, text) => {
    expect(describeUnsavedListMetadata(t, fields, creating)).toBe(text);
  });
});

describe("기존 표지 위치 옮기기", () => {
  const list: MediaList = {
    id: 1, title: "주말", description: "", kind: "manual", cover_url: "/cover.jpg", cover_focus_x: 0.5, cover_focus_y: 0.5, has_custom_cover: true,
    item_count: 0, rules: null, share_path: "", items: [], created_at: "", updated_at: ""
  };
  const onClose = vi.fn();
  function adjust() {
    onClose.mockReset();
    render(<DialogPresence><ListMetadataDialog initial={list} onClose={onClose} onSave={() => {}} pending={false} /></DialogPresence>);
    fireEvent.click(screen.getByRole("button", { name: /위치 조정/ }));
  }
  async function closingQuestion() {
    await userEvent.click(screen.getAllByRole("button", { name: ko.common.dialogFrame.close })[0]);
    const question = document.querySelector<HTMLElement>("[role=alertdialog]");
    return question ? within(question).getByText(t("lists.metadata.unsaved", { fields: ko.lists.metadata.cover })).textContent : null;
  }

  test("제자리 → 묻지 않음", async () => {
    adjust();
    fireEvent.click(screen.getByRole("button", { name: "제자리" }));
    expect(await closingQuestion()).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  test("옮김 → 표지 변경 확인", async () => {
    adjust();
    fireEvent.click(screen.getByRole("button", { name: "왼쪽으로" }));
    expect(await closingQuestion()).toBe(t("lists.metadata.unsaved", { fields: ko.lists.metadata.cover }));
  });

  test("옮긴 뒤 위치 조정 취소 → 묻지 않음", async () => {
    adjust();
    fireEvent.click(screen.getByRole("button", { name: "왼쪽으로" }));
    fireEvent.click(screen.getByRole("button", { name: "위치 취소" }));
    expect(await closingQuestion()).toBeNull();
  });
});

test("일부 저장 뒤 → 저장 버튼과 닫기 확인이 같은 저장값과 비교", async () => {
  const list: MediaList = {
    id: 1, title: "봄", description: "", kind: "manual", cover_url: "", cover_focus_x: 0.5, cover_focus_y: 0.5, has_custom_cover: false,
    item_count: 0, rules: null, share_path: "", items: [], created_at: "", updated_at: ""
  };
  // The dialog opened on "봄" and its partial save stored "여름"; the field is back on "봄".
  render(<DialogPresence><ListMetadataDialog baseline={{ ...list, title: "여름" }} initial={list} onClose={() => {}} onSave={() => {}} pending={false} /></DialogPresence>);
  expect(screen.getByRole("button", { name: ko.detail.artwork.save }).hasAttribute("disabled")).toBe(false);
  await userEvent.click(screen.getAllByRole("button", { name: ko.common.dialogFrame.close })[0]);
  expect(document.querySelector("[role=alertdialog]") !== null).toBe(true);
});
