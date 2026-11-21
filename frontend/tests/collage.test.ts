import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { afterEach, describe, expect, test } from "vitest";

import { loadCollageDraft, saveCollageDraft } from "../src/features/tools/collageDraft";
import { exportScale, wrapTitle } from "../src/features/tools/collageImage";
import { collageLayout, textColorOn } from "../src/features/tools/collageLayout";
import { cellRecords, defaultCollageSettings, emptyCollageCells, fillCells, placeWork, swapCells, trimCells } from "../src/features/tools/collageModel";
import { type BoardWork, libraryShelfGroups, listShelfGroup } from "../src/features/tools/workShelfModel";
import { storedMediaType } from "../src/lib/mediaDefinitions";
import type { MediaListItem } from "../src/types/lists";
import { libraryRecord, workScope } from "./factories";

const work = (key: string): BoardWork => ({ key, title: key, posterUrl: "" });

describe("콜라주 판", () => {
  test("빈 칸만 앞에서부터 채우고 이미 담은 작품은 건너뜀", () => {
    const cells = emptyCollageCells();
    cells[1] = work("harbor");
    const result = fillCells(cells, 4, [work("harbor"), work("lantern"), work("orchard"), work("lantern"), work("summit"), work("tide")]);
    expect(result.cells.slice(0, 5).map((cell) => cell?.key ?? null)).toEqual(["lantern", "harbor", "orchard", "summit", null]);
    expect(result).toMatchObject({ added: 3, leftOver: 1 });
  });

  test("판을 줄임 → 판 밖 칸의 작품은 빠짐", () => {
    const cells = placeWork(placeWork(emptyCollageCells(), 3, work("harbor")), 12, work("lantern"));
    expect(trimCells(cells, 9).flatMap((cell) => cell ? [cell.key] : [])).toEqual(["harbor"]);
  });

  test("끌어 놓은 두 칸 → 서로 바뀜, 빈 칸과도 바뀜", () => {
    const cells = emptyCollageCells();
    cells[0] = work("harbor");
    cells[2] = work("lantern");
    expect(swapCells(cells, 0, 2).slice(0, 3).map((cell) => cell?.key ?? null)).toEqual(["lantern", null, "harbor"]);
    expect(swapCells(cells, 0, 1).slice(0, 3).map((cell) => cell?.key ?? null)).toEqual([null, "harbor", "lantern"]);
  });

  test("목록에서 끌어 놓은 작품 → 그 칸의 작품을 바꾸고 다른 칸의 같은 작품은 비움", () => {
    const cells = emptyCollageCells();
    cells[0] = work("harbor");
    cells[1] = work("lantern");
    expect(placeWork(cells, 1, work("harbor")).slice(0, 2).map((cell) => cell?.key ?? null)).toEqual([null, "harbor"]);
  });

  test("종류별 묶음 → 그 종류만, 평점 순은 점수 없는 작품을 뒤로", () => {
    const row = (id: number, mediaType: "anime" | "movie", score: number | null, updatedAt: string) => libraryRecord({
      score, updated_at: updatedAt,
      item: { id, title: `작품 ${id}`, media_type: mediaType, source: { provider: "anilist", id: String(id), url: "" } }
    });
    const library = [
      row(1, "anime", null, "2026-03-01T00:00:00Z"), row(2, "anime", 8, "2026-01-01T00:00:00Z"),
      row(3, "movie", 10, "2026-02-01T00:00:00Z"), row(4, "anime", 9.5, "2026-02-01T00:00:00Z")
    ];
    const anime = (sort: "score" | "recent") => libraryShelfGroups(t, library, "type", sort, "").find((group) => group.key === "anime")?.works.map((item) => item.title);
    expect(anime("score")).toEqual(["작품 4", "작품 2", "작품 1"]);
    expect(anime("recent")).toEqual(["작품 1", "작품 4", "작품 2"]);
  });
});

describe("작품 목록", () => {
  const library = [
    libraryRecord({ status: "completed", score: 7, item: { id: 1, title: "새벽 정류장", media_type: "movie", source: { provider: "tmdb", id: "1", url: "" } } }),
    libraryRecord({ status: "in_progress", item: { id: 2, title: "밤의 항구", media_type: "anime", source: { provider: "anilist", id: "2", url: "" } } }),
    libraryRecord({ status: "completed", score: 9, item: { id: 3, title: "등대지기", media_type: "anime", source: { provider: "anilist", id: "3", url: "" } } })
  ];
  const summary = (groups: ReturnType<typeof libraryShelfGroups>) => groups.map((group) => [group.label, group.works.map((item) => item.title)]);

  test("상태별 → 라이브러리 순서대로, 빈 상태는 뺌", () => {
    expect(summary(libraryShelfGroups(t, library, "status", "score", ""))).toEqual([[ko.media.statuses.inProgress, ["밤의 항구"]], [ko.media.statuses.completed, ["등대지기", "새벽 정류장"]]]);
  });

  test("리스트 → 리스트 순서 그대로 한 묶음, 제목 검색도 적용", () => {
    const listed = (id: number, title: string): MediaListItem => ({
      id, slug: "listed", title, original_title: null, media_type: storedMediaType("movie"), release_year: null, total: null, progress_unit: "item",
      source: { provider: "tmdb", id: String(id), url: "" }, images: { poster: { url: "" }, backdrop: { url: "" } },
      classification: { automatic: "movie", override: null, effective: "movie" }, preview: null
    });
    const items = [listed(5, "밤의 항구"), listed(6, "등대지기"), listed(7, "항구 마을")];
    const group = listShelfGroup({ id: 3, title: "겨울에 볼 것", items }, "항구");
    expect([group.label, group.works.map((item) => item.title)]).toEqual(["겨울에 볼 것", ["밤의 항구", "항구 마을"]]);
  });

  test("종류별과 제목 검색", () => {
    expect(summary(libraryShelfGroups(t, library, "type", "score", "항구"))).toEqual([[ko.media.categories.anime, ["밤의 항구"]]]);
  });

  test("여러 감상 기록이 있는 작품 → 최신 기록의 상태와 점수로 한 번만 표시", () => {
    const item = library[0].item;
    const rows = [
      libraryRecord({ item, status: "completed", score: 10, updated_at: "2026-01-01T00:00:00Z" }),
      libraryRecord({ item, status: "in_progress", score: 5, updated_at: "2026-03-01T00:00:00Z" }),
      libraryRecord({ item, status: "completed", score: 9, updated_at: "2026-02-01T00:00:00Z" }),
      libraryRecord({ item: library[2].item, status: "in_progress", score: 7 })
    ];
    expect(summary(libraryShelfGroups(t, rows, "status", "score", ""))).toEqual([
      [ko.media.statuses.inProgress, ["등대지기", "새벽 정류장"]]
    ]);
    expect(libraryShelfGroups(t, rows, "type", "recent", "").flatMap((group) => group.works)).toHaveLength(2);
  });

  test("칸의 기록 → 라이브러리 카드 문구와 마지막 점수, 진행 중은 상태를 앞에, 같은 작품은 최근 기록", () => {
    const item = { id: 4, title: "겨울 정원", media_type: "anime" as const, source: { provider: "anilist", id: "4", url: "" } };
    const records = cellRecords(t, [
      libraryRecord({ status: "completed", last_score: 6, updated_at: "2026-01-01T00:00:00Z", item }),
      libraryRecord({ status: "completed", last_score: 9, updated_at: "2026-05-01T00:00:00Z", item }),
      libraryRecord({ status: "planned", last_score: null, item: { ...item, id: 5, title: "가을 편지", source: { provider: "anilist", id: "5", url: "" } } }),
      libraryRecord({ status: "in_progress", progress: { value: 3, total: 12, unit: "episode" }, item: { ...item, id: 6, title: "봄 소풍", source: { provider: "anilist", id: "6", url: "" } } }),
      libraryRecord({ status: "in_progress", progress: { value: 0, total: 12, unit: "episode" }, item: { ...item, id: 7, title: "여름 바다", source: { provider: "anilist", id: "7", url: "" } } })
    ]);
    expect(records.get("anilist:anime:4")).toEqual({ summary: ko.media.statuses.completed, score: 9 });
    expect(records.get("anilist:anime:5")?.score).toBeNull();
    expect(records.get("anilist:anime:6")?.summary).toMatch(/^진행 중 · .*3/);
    expect(records.get("anilist:anime:7")?.summary).toBe(ko.media.statuses.inProgress);

    // A collage shows works, so a series gives its whole progress and names no season.
    const series = cellRecords(t, [libraryRecord({
      status: "in_progress", progress: { value: 10, total: 20, unit: "episode" },
      scope: workScope({ kind: "season_group", counts_seasons: true }),
      item: { ...item, id: 8, source: { provider: "anilist", id: "8", url: "" } }
    })]);
    expect(series.get("anilist:anime:8")?.summary).toMatch(/^진행 중 · .*10 \/ 20$/);
  });
});

describe("콜라주 이미지", () => {
  // One unit per character, so widths read as character counts.
  const measure = (value: string) => Array.from(value).length;

  test("한 줄에 들어가는 제목 → 그대로", () => {
    expect(wrapTitle("새벽 정류장", 10, measure)).toEqual(["새벽 정류장"]);
  });

  test("긴 제목 → 띄어쓰기에서 나누고 둘째 줄을 말줄임", () => {
    expect(wrapTitle("밤의 항구에서 만난 등대지기의 마지막 여름", 10, measure)).toEqual(["밤의 항구에서", "만난 등대지기의…"]);
  });

  test("띄어쓰기 없는 긴 제목 → 글자에서 나눔", () => {
    expect(wrapTitle("가나다라마바사아자차카타파하", 5, measure)).toEqual(["가나다라마", "바사아자…"]);
  });

  test("맨 위 제목 → 포스터 크기는 그대로, 판만 길어짐", () => {
    const plain = collageLayout(defaultCollageSettings);
    const titled = collageLayout({ ...defaultCollageSettings, heading: "올해의 작품" });
    expect(titled.cellWidth).toBe(plain.cellWidth);
    expect(titled.height).toBeGreaterThan(plain.height);
    expect(titled.width).toBe(plain.width);
  });

  test("포스터 아래 글자 → 숨기기, 제목, 제목과 기록 순으로 줄이 길어지고 모서리는 앱 카드 비율", () => {
    const [none, title, record] = (["none", "title", "record"] as const).map((titles) => collageLayout({ ...defaultCollageSettings, titles }));
    expect(none.rowHeight).toBe(none.cellHeight);
    expect(title.rowHeight).toBeGreaterThan(none.rowHeight);
    expect(record.rowHeight).toBeGreaterThan(title.rowHeight);
    expect(none.posterRadius / none.cellWidth).toBeCloseTo(17 / 190);
  });

  test("보통 판 → 포스터를 500px로 그림", () => {
    const layout = collageLayout(defaultCollageSettings);
    expect(layout.cellWidth * exportScale(layout)).toBe(500);
  });

  test("아주 큰 판 → iOS 캔버스 한도 안으로 화질만 낮춤", () => {
    const huge = collageLayout({ ...defaultCollageSettings, columns: 10, rows: 10, padding: 80, titles: "record" });
    const scale = exportScale(huge);
    expect(scale).toBeLessThan(5);
    expect(huge.width * scale * huge.height * scale).toBeLessThan(16_777_216);
  });

  test("밝은 배경 → 어두운 글자, 어두운 배경 → 밝은 글자", () => {
    expect(textColorOn("#f4f1e8")).toBe("#111111");
    expect(textColorOn("#111111")).toBe("#ffffff");
  });
});

describe("만들던 판 보관", () => {
  afterEach(() => sessionStorage.clear());

  test("저장한 판 → 다시 열면 그대로", () => {
    const cells = placeWork(emptyCollageCells(), 2, work("봄의 정원"));
    saveCollageDraft(1, { settings: { ...defaultCollageSettings, columns: 6, heading: "올해의 작품" }, cells });
    const draft = loadCollageDraft(1);
    expect(draft.settings.columns).toBe(6);
    expect(draft.settings.heading).toBe("올해의 작품");
    expect(draft.cells[2]?.title).toBe("봄의 정원");
  });

  test("판 밖 칸에 작품이 남은 예전 저장본 → 판 밖 작품은 빠짐", () => {
    const cells = placeWork(placeWork(emptyCollageCells(), 0, work("봄의 정원")), 40, work("겨울 항구"));
    saveCollageDraft(1, { settings: defaultCollageSettings, cells });
    expect(loadCollageDraft(1).cells.flatMap((cell) => cell ? [cell.title] : [])).toEqual(["봄의 정원"]);
  });

  test("다른 계정이 저장한 판 → 빈 판", () => {
    saveCollageDraft(1, { settings: { ...defaultCollageSettings, heading: "남의 판" }, cells: placeWork(emptyCollageCells(), 0, work("남의 작품")) });
    expect(loadCollageDraft(2)).toEqual({ settings: defaultCollageSettings, cells: emptyCollageCells() });
  });

  test("없어진 설정과 모르는 값 → 기본값", () => {
    sessionStorage.setItem("plot-collage-draft", JSON.stringify({ owner: 1, settings: { columns: "많이", quality: "high", titles: "below" }, cells: [] }));
    const draft = loadCollageDraft(1);
    expect(draft.settings).toEqual(defaultCollageSettings);
    expect(draft.cells).toEqual(emptyCollageCells());
  });

  test("깨진 기록 → 빈 판", () => {
    sessionStorage.setItem("plot-collage-draft", "{");
    expect(loadCollageDraft(1).cells.every((cell) => cell === null)).toBe(true);
  });

  test.each([
    { columns: 0 }, { columns: 11 }, { rows: 1.5 }, { rows: -1 },
    { gap: -1 }, { gap: 41 }, { padding: 81 }, { padding: 3 },
    { background: "red" }, { background: "#fff" }, { background: "#123456" }, { heading: "가".repeat(61) },
    { headingAlign: "justify" }
  ])("허용 범위를 벗어난 설정 %j → 해당 항목만 기본값으로 복구", (invalid) => {
    const cells = placeWork(emptyCollageCells(), 0, work("보관할 작품"));
    sessionStorage.setItem("plot-collage-draft", JSON.stringify({ owner: 1, settings: { ...invalid, titles: "record" }, cells }));
    expect(loadCollageDraft(1)).toEqual({ settings: { ...defaultCollageSettings, titles: "record" }, cells });
  });
});
