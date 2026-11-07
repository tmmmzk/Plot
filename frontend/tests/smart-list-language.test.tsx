import { en } from "../src/i18n/en";
import { ko } from "../src/i18n/ko";
import { act, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { currentLanguage, setLanguage, t } from "../src/i18n";
import { SmartListRuleSummary } from "../src/features/lists/SmartListRuleSummary";

test("언어 변경 → 스마트 리스트 조건의 언어 이름도 갱신", () => {
  const language = currentLanguage();
  setLanguage("ko");
  render(<SmartListRuleSummary rules={{ conditions: [{ field: "language", values: ["en", "ja"] }], sort: "recent" }} />);
  expect(screen.getByText(t("lists.rules.conditionSummary", { label: ko.detail.metadata.language, value: "영어, 일본어" }))).toBeInTheDocument();
  try {
    act(() => setLanguage("en"));
    expect(screen.getByText(t("lists.rules.conditionSummary", { label: en.detail.metadata.language, value: "English, Japanese" }))).toBeInTheDocument();
    act(() => setLanguage("ko"));
    expect(screen.getByText(t("lists.rules.conditionSummary", { label: ko.detail.metadata.language, value: "영어, 일본어" }))).toBeInTheDocument();
  } finally {
    act(() => setLanguage(language));
  }
});
