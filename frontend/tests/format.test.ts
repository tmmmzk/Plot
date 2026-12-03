import { afterEach, describe, expect, test, vi } from "vitest";

import { currentLanguage, setLanguage } from "../src/i18n";
import { formatCompactCount, formatDateTime, formatLanguage, formatPartialDate, formatTime } from "../src/lib/format";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { PartialDate } from "../src/types/media";

const date = (value: string, precision: PartialDate["precision"]): PartialDate => ({ value, precision, basis: "reported" });
const dayFirst = { ...defaultPreferences, date_format: "dd/mm/yyyy" } as const;

describe("부분 날짜", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test.each(["Asia/Seoul", "America/Los_Angeles"])("시간대 %s → 연/월/글자 날짜에 1일 붙이지 않음", (zone) => {
    vi.stubEnv("TZ", zone);
    expect(formatPartialDate(date("1991", "year"), dayFirst)).toBe("1991");
    expect(formatPartialDate(date("1991-11", "month"), dayFirst)).toBe("1991-11");
    expect(formatPartialDate(date("Spring 1991", "text"), dayFirst)).toBe("Spring 1991");
  });

  test.each(["Asia/Seoul", "America/Los_Angeles"])("시간대 %s → 일 단위 날짜가 하루 밀리지 않음", (zone) => {
    vi.stubEnv("TZ", zone);
    expect(formatPartialDate(date("2024-01-01", "day"), dayFirst)).toBe("01/01/2024");
  });

  test.each([
    ["yyyy-mm-dd", "05-03"], ["yyyy.mm.dd", "05.03"], ["dd/mm/yyyy", "03/05"], ["mm/dd/yyyy", "05/03"]
  ] as const)("연도 없는 생일 + %s → %s", (date_format, shown) => {
    expect(formatPartialDate(date("--05-03", "month_day"), { ...defaultPreferences, date_format })).toBe(shown);
  });
});

test.each([["en", "영어"], ["ja", "일본어"], ["yue", "광둥어"], ["qqq", "qqq"], ["", ""]])("언어 코드 %o → %o", (code, name) => {
  expect(formatLanguage(code)).toBe(name);
});

test("언어 이름은 현재 UI 언어를 따르고 한국어로 돌아오면 원래 이름을 표시", () => {
  const language = currentLanguage();
  try {
    setLanguage("en");
    expect(formatLanguage("en")).toBe("English");
    expect(formatLanguage("JA")).toBe("Japanese");
    expect(formatLanguage("qqq")).toBe("qqq");
    expect(formatLanguage("invalid-code")).toBe("invalid-code");
    setLanguage("ko");
    expect(formatLanguage("en")).toBe("영어");
    expect(formatLanguage("ja")).toBe("일본어");
  } finally {
    setLanguage(language);
  }
});

describe("시각과 큰 수", () => {
  // Without a zone, so it reads as the same local time wherever the tests run.
  const moment = "2026-12-02T15:05:00";

  test("시각 → 12시간/24시간 설정과 화면 언어의 오전/오후", () => {
    expect(formatTime(moment, { ...defaultPreferences, language: "en", time_format: "24h" })).toBe("15:05");
    expect(formatTime(moment, { ...defaultPreferences, language: "en", time_format: "12h" })).toBe("03:05 PM");
    expect(formatTime(moment, { ...defaultPreferences, language: "ko", time_format: "12h" })).toBe("오후 03:05");
  });

  test("날짜와 시각 → 날짜 형식을 따르고, 읽지 못하면 없음", () => {
    expect(formatDateTime(moment, { ...dayFirst, time_format: "24h" })).toBe("02/12/2026 15:05");
    expect(formatDateTime("언젠가", defaultPreferences)).toBeNull();
  });

  test("큰 수 → 화면 언어의 줄임말", () => {
    const language = currentLanguage();
    try {
      setLanguage("ko");
      expect(formatCompactCount(15300)).toBe("1.5만");
      setLanguage("en");
      expect(formatCompactCount(15300)).toBe("15.3K");
    } finally {
      setLanguage(language);
    }
  });
});
