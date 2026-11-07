import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { Pagination } from "../src/components/ui/Pagination";

function show(props: { page: number; totalPages: number | null; hasNext: boolean; loading?: boolean }) {
  const onChange = vi.fn();
  render(<Pagination {...props} onChange={onChange} />);
  return onChange;
}
const numberButtons = () => screen.queryAllByRole("button", { name: new RegExp(`^${ko.common.pagination.page.replace("{page}", "\\d+")}$`) });

describe("검색 페이지 넘김", () => {
  test.each([1, 20])("전체 수 모름, %i페이지 → 번호 버튼 없이 현재 페이지만", (page) => {
    show({ page, totalPages: null, hasNext: true });
    expect(numberButtons()).toHaveLength(0);
    expect(screen.getByLabelText(t("common.pagination.page", { page }))).toHaveAttribute("aria-current", "page");
  });

  test("전체 수 모름 + 다음 → 다음 페이지", async () => {
    const onChange = show({ page: 8, totalPages: null, hasNext: true });
    await userEvent.click(screen.getByRole("button", { name: ko.common.pagination.next }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(9);
  });

  test("주소로 바로 연 페이지 + 이전 → 앞 페이지", async () => {
    const onChange = show({ page: 20, totalPages: null, hasNext: true });
    await userEvent.click(screen.getByRole("button", { name: ko.common.pagination.previous }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(19);
  });

  test("전체 수가 큼 → 번호 버튼 6개와 생략 표시", () => {
    show({ page: 500, totalPages: 500, hasNext: false });
    expect(numberButtons()).toHaveLength(6);
    expect(screen.getByText("…")).toBeInTheDocument();
  });

  test("마지막 페이지 → 다음 버튼 꺼짐", () => {
    show({ page: 500, totalPages: 500, hasNext: false });
    expect(screen.getByRole("button", { name: ko.common.pagination.next })).toBeDisabled();
  });

  test("다른 번호 → 그 페이지", async () => {
    const onChange = show({ page: 2, totalPages: 5, hasNext: true });
    await userEvent.click(screen.getByRole("button", { name: t("common.pagination.page", { page: "5" }) }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(5);
  });

  test("받는 중 → 모든 버튼 꺼짐", () => {
    show({ page: 2, totalPages: 5, hasNext: true, loading: true });
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  });

  test("한 페이지뿐 → 넘김 없음", () => {
    show({ page: 1, totalPages: 1, hasNext: false });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
});
