import { afterEach, describe, expect, test, vi } from "vitest";

import { formatLanguage, formatPartialDate } from "../src/lib/format";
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
