import { t, type Translate } from "../src/i18n";

import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { EpisodeRow, StructureItemRow } from "../src/features/detail/StructureContent";
import { getDetailRows, type DetailRowsSource } from "../src/features/detail/detailMetadata";
import { createCatalogDetailModel } from "../src/features/detail/detailModels";
import { defaultPreferences, emptyCatalog, storedMediaType } from "../src/lib/mediaDefinitions";
import type { MediaCategory, Publication } from "../src/types/media";
import { catalogDetail, searchResult } from "./factories";

const date = (value: string, precision: "year" | "month" | "day" | "text", basis: "reported" | "scheduled" = "reported") => ({ value, precision, basis });
const pages = (value: number, basis: "reported" | "estimate" = "reported") => ({ value, unit: "page", basis }) as const;
const dayFirst = { ...defaultPreferences, date_format: "dd/mm/yyyy" } as const;

function rows(t: Translate, publication: Publication | null, { provider = "yes24", media_type = "book", release_year = null }: Partial<Omit<DetailRowsSource, "media_type">> & { media_type?: MediaCategory } = {}, preferences = defaultPreferences) {
  return Object.fromEntries(getDetailRows(t, { provider, classification: { effective: media_type }, media_type: storedMediaType(media_type), release_year, total: null, catalog: { ...emptyCatalog, publication } }, preferences));
}

// A book whose details came, with its first and edition dates, total pages and the given publication.
function bookModel(t: Translate, publication: Publication | null, detail: { release_year?: number | null } = {}, media_type: "book" | "manga" = "book") {
  const result = searchResult({ media_type, release_year: 1999, total: 9999, source: { provider: "yes24", id: "1", url: "" } });
  return createCatalogDetailModel(t, { preferences: defaultPreferences, library: [], result, detail: catalogDetail({ ...detail, catalog: { ...emptyCatalog, publication } }) });
}

describe("작품 정보 칸: 출판", () => {
  // A revised edition with every edition field the rows read.
  const edition: Publication = {
    first_published_at: date("1951", "year"),
    edition: {
      published_at: date("1991-11", "month"), pages: pages(320), languages: ["en", "fr"], isbns: ["9780000000001", "0000000001"],
      publishers: ["가상 출판사"], statement: "개정판", physical_description: "삽화 ; 22cm", volume_label: "2", series_title: "가상 총서"
    }
  };

  test.each([
    ["최초 출간", "1951"],
    ["출간일", "1991-11"],
    ["페이지", t("common.format.pageQuantity", { value: 320 })],
    ["언어", "영어, 프랑스어"],
    ["ISBN", "9780000000001, 0000000001"],
    ["출판사", "가상 출판사"],
    ["판사항", "개정판"],
    ["물리 사양", "삽화 ; 22cm"],
    ["권차", "2"],
    ["총서", "가상 총서"]
  ])("판본 → %s: %s", (label, value) => {
    expect(rows(t, edition)[label]).toBe(value);
  });

  test("만화 → 최초 출간 대신 출간 시작", () => {
    expect(rows(t, { first_published_at: date("2022", "year") }, { media_type: "manga" })["출간 시작"]).toBe("2022");
  });

  test("Open Library 판본 날짜 → 판본 출간일", () => {
    expect(rows(t, { edition: { published_at: date("1991-11", "month") } }, { provider: "open-library" })["판본 출간일"]).toBe("1991-11");
  });

  test("추정 쪽수 → 약 N쪽", () => {
    expect(rows(t, { estimated_pages: pages(304, "estimate") })["페이지"]).toBe(t("common.format.estimatedPageQuantity", { value: 304 }));
  });

  test("값 없는 칸 → 행 없음", () => {
    expect(rows(t, { edition: { statement: null, pages: null } })).not.toHaveProperty("판사항");
    expect(rows(t, null)).not.toHaveProperty("페이지");
  });

  test("출간 예정 날짜 → 출간 예정", () => {
    expect(rows(t, { edition: { published_at: date("2027-01", "month", "scheduled") } })["출간 예정"]).toBe("2027-01");
  });

  test("일 단위 날짜 → 날짜 형식 설정, 월 단위 → 그대로", () => {
    const shown = rows(t, { first_published_at: date("1965-08", "month"), edition: { published_at: date("2021-01-22", "day") } }, {}, dayFirst);
    expect(shown).toMatchObject({ 출간일: "22/01/2021", "최초 출간": "1965-08" });
  });
});

describe("기록 분량", () => {
  test.each([
    ["확정 쪽수", { edition: { pages: pages(207) } }, "book", 207],
    ["쪽수 0", { edition: { pages: pages(0) } }, "book", null],
    ["추정 쪽수", { estimated_pages: pages(304, "estimate") }, "book", null],
    ["만화 챕터", { chapters: { value: 12, unit: "chapter", basis: "reported" }, volumes: { value: 7, unit: "volume", basis: "reported" } }, "manga", 12],
    ["만화 권수만", { chapters: { value: 0, unit: "chapter", basis: "reported" }, volumes: { value: 7, unit: "volume", basis: "reported" } }, "manga", null]
  ] as const)("%s → %s", (_, publication, kind, total) => {
    expect(bookModel(t, publication, {}, kind).enrichedResult.total).toBe(total);
  });

  test("상세 오기 전 → 검색 결과의 분량", () => {
    const result = searchResult({ media_type: "book", total: 9999 });
    expect(createCatalogDetailModel(t, { preferences: defaultPreferences, library: [], result }).enrichedResult.total).toBe(9999);
  });
});

describe("출간 연도만 있는 작품", () => {
  test.each([
    ["상세에 연도 없음", {}, 1999],
    ["상세 연도", { release_year: 2005 }, 2005],
    ["상세가 연도를 지움", { release_year: null }, null]
  ] as const)("%s → 출간 연도 %s", (_, detail, year) => {
    const model = bookModel(t, null, detail);
    expect(model.enrichedResult.release_year).toBe(year);
    expect(Object.fromEntries(model.rows)["출간 연도"]).toBe(year === null ? undefined : String(year));
  });

  test("연도 → 날짜 행으로 바꾸지 않음", () => {
    expect(Object.fromEntries(bookModel(t, null).rows)).not.toHaveProperty("출간일");
  });

  test("판본 날짜 있음 → 출간 연도 대신 출간일", () => {
    const shown = Object.fromEntries(bookModel(t, { edition: { published_at: date("2005-06", "month") } }, { release_year: 2005 }).rows);
    expect(shown).toMatchObject({ 출간일: "2005-06" });
    expect(shown).not.toHaveProperty("출간 연도");
  });
});

describe("구성 목록 줄", () => {
  test("판본 → 출판사 둘/쪽수/월 단위 출간일", () => {
    const item = { id: "edition", title: "판본", description: "", duration_minutes: null, external_url: "", image_url: "", number: null,
      publishers: ["첫 출판사", "둘째 출판사", "셋째 출판사"], pages: 240, released_at: date("1991-11", "month") };
    render(<StructureItemRow item={item} preferences={defaultPreferences} />);
    expect(screen.getByText("첫 출판사 · 둘째 출판사 · 240페이지 · 1991-11")).toBeInTheDocument();
  });

  test("에피소드 → 회차 번호/방영일/러닝타임과 평점", () => {
    const item = { id: "9", title: "둘째 화", description: "", duration_minutes: 48, external_url: "", image_url: "", number: 2, season_number: 1, publishers: [], pages: null, released_at: date("2024-03-08", "day"), rating: { value: 7.84, scale: 10 as const } };
    render(<EpisodeRow item={item} preferences={defaultPreferences} />);
    for (const fact of ["에피소드 2", "2024-03-08", "48분"]) expect(screen.getByText(fact)).toBeInTheDocument();
    expect(screen.getByTitle("평점 7.8 / 10")).toHaveTextContent("7.8");
  });

  test("번호/사진/평점 없는 에피소드 → 빈 칸 없이 아는 것만", () => {
    const item = { id: "special", title: "스페셜", description: "", duration_minutes: null, external_url: "", image_url: "", number: null, season_number: 0, publishers: [], pages: null, released_at: date("2024-12-24", "day"), rating: null };
    render(<EpisodeRow item={item} preferences={defaultPreferences} />);
    expect(screen.getByText("2024-12-24")).toBeInTheDocument();
    expect(screen.queryByText(/에피소드|평점/)).toBeNull();
  });
});
