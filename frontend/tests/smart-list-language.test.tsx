import { act, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { currentLanguage, setLanguage } from "../src/i18n";
import { SmartListRuleSummary } from "../src/features/lists/SmartListRuleSummary";

test("언어 변경 → 스마트 리스트 조건의 언어 이름도 갱신", () => {
  const language = currentLanguage();
  setLanguage("ko");
  render(<SmartListRuleSummary rules={{ conditions: [{ field: "language", values: ["en", "ja"] }], sort: "recent" }} />);
  expect(screen.getByText("언어: 영어, 일본어")).toBeInTheDocument();
  try {
    act(() => setLanguage("en"));
    expect(screen.getByText("언어: English, Japanese")).toBeInTheDocument();
    act(() => setLanguage("ko"));
    expect(screen.getByText("언어: 영어, 일본어")).toBeInTheDocument();
  } finally {
    act(() => setLanguage(language));
  }
});
