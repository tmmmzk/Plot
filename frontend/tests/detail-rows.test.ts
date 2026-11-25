import { t, type Translate } from "../src/i18n";
import { ko } from "../src/i18n/ko";

import { describe, expect, test } from "vitest";

import { getDetailRows, type DetailRowsSource } from "../src/features/detail/detailMetadata";
import { hasGameTimeToBeat } from "../src/features/detail/MediaOverview";
import { defaultPreferences, emptyCatalog, storedMediaType } from "../src/lib/mediaDefinitions";
import type { Catalog, MediaCategory } from "../src/types/media";
import { company, contributors, person } from "./factories";

type Source = Partial<Omit<DetailRowsSource, "catalog" | "media_type">> & { catalog?: Partial<Catalog>; media_type?: MediaCategory };

function rows(t: Translate, { catalog = {}, media_type = "movie", ...item }: Source = {}) {
  return Object.fromEntries(getDetailRows(t, { provider: "tmdb", classification: { effective: media_type }, release_year: null, total: null, ...item, media_type: storedMediaType(media_type), catalog: { ...emptyCatalog, ...catalog } }, defaultPreferences));
}
const game = (fields: Partial<NonNullable<Catalog["game"]>>) => ({ game_type: null, platforms: [], released_at: null, status: null, time_to_beat: null, version_title: null, ...fields });
const screen = (fields: Partial<NonNullable<Catalog["screen"]>>) => ({
  runtime: null, original_language: null, format: null, broadcast_season: null, status: null, episode_count: null, released_at: null, ended_at: null, ...fields
});

describe("카테고리 행", () => {
  test("분류 없음 → 작품 종류", () => {
    expect(rows(t, { media_type: "book" })[ko.detail.metadata.category]).toBe(ko.media.categories.book);
  });

  test("사용자 지정 분류 → 지정한 카테고리", () => {
    expect(rows(t, { media_type: "book", classification: { effective: "manga" } })[ko.detail.metadata.category]).toBe(ko.media.categories.manga);
  });

  test("기록 카테고리만 있음 → 그 카테고리", () => {
    expect(rows(t, { media_type: "book", classification: { effective: "manga" } })[ko.detail.metadata.category]).toBe(ko.media.categories.manga);
  });
});

describe("제작진/회사 행", () => {
  test("영화 → 감독/각본/원작/제작사", () => {
    const shown = rows(t, { catalog: { contributors: contributors(
      [person("가상 감독", ["director", "screenplay"], { source: "credits.crew" }), person("가상 소설가", ["original_creator"], { source: "credits.crew" })],
      [company("가상 영화사", ["production"])]
    ) } });
    expect(shown).toMatchObject({ [ko.detail.metadata.director]: "가상 감독", [ko.detail.metadata.screenplay]: "가상 감독", [ko.detail.metadata.original]: "가상 소설가", [ko.detail.metadata.productionCompanies]: "가상 영화사" });
  });

  test("TV → 기획/제작사/방송사", () => {
    const shown = rows(t, { media_type: "tv", catalog: { contributors: contributors(
      [person("가상 기획자", ["creator"], { source: "created_by" })],
      [company("가상 제작사", ["production"]), company("가상 방송사", ["network"], "networks")]
    ) } });
    expect(shown).toMatchObject({ [ko.detail.metadata.creator]: "가상 기획자", [ko.detail.metadata.productionCompanies]: "가상 제작사", [ko.detail.metadata.networks]: "가상 방송사" });
  });

  test("애니 → 스튜디오", () => {
    expect(rows(t, { media_type: "anime", provider: "anilist", catalog: { contributors: contributors([], [company("가상 스튜디오", ["animation_studio"], "studios")]) } })[ko.detail.metadata.studios]).toBe("가상 스튜디오");
  });

  test("게임 → 개발사/배급사/기타 참여사", () => {
    const shown = rows(t, { media_type: "game", provider: "igdb", catalog: { contributors: contributors([], [
      company("직접 배급하는 개발사", ["developer", "publisher"], "involved_companies"),
      company("가상 배급사", ["publisher"], "involved_companies"),
      company("가상 이식사", ["other"], "involved_companies")
    ]) } });
    expect(shown).toMatchObject({ [ko.detail.metadata.developer]: "직접 배급하는 개발사", [ko.detail.metadata.distributor]: "직접 배급하는 개발사, 가상 배급사", [ko.detail.metadata.otherCompanies]: "가상 이식사" });
  });

  test("책 → 저자는 역할을 괄호로, 감수/번역은 따로", () => {
    const shown = rows(t, { media_type: "book", provider: "yes24", catalog: { contributors: contributors([
      person("원작자 A", ["original_creator"]), person("그림 작가 B", ["artist"]), person("감수자 C", ["supervisor"]),
      person("번역가 D", ["translator"]), person("번역가 E", ["translator"])
    ]) } });
    expect(shown).toMatchObject({ [ko.detail.metadata.author]: `원작자 A (${ko.detail.metadata.original}), 그림 작가 B (${ko.detail.metadata.artist})`, [ko.detail.metadata.supervisor]: "감수자 C", [ko.detail.metadata.translator]: "번역가 D, 번역가 E" });
  });

  test("역할이 여럿인 저자 → 한 번만, 역할은 함께", () => {
    const shown = rows(t, { media_type: "book", provider: "yes24", catalog: { contributors: contributors([
      person("만화가 A", ["writer", "artist", "other"], { source_roles: [ko.detail.metadata.writer, "그림", "채색"] }),
      person("기획자 B", ["other"], { source_roles: ["기획"] })
    ]) } });
    expect(shown).toMatchObject({ [ko.detail.metadata.author]: `만화가 A (${ko.detail.metadata.writer}·${ko.detail.metadata.artist})`, [ko.detail.metadata.otherContributors]: "기획자 B (기획)" });
  });
});

describe("영상 행", () => {
  test("영화 러닝타임 → N분", () => {
    expect(rows(t, { catalog: { screen: screen({ runtime: { minutes: 141, scope: "work", basis: "reported" } }) } })[ko.detail.metadata.runtime]).toBe(t("detail.metadata.runtimeValue", { minutes: 141 }));
  });

  test("회당 러닝타임 → 회당 N분", () => {
    expect(rows(t, { media_type: "tv", catalog: { screen: screen({ runtime: { minutes: 24, scope: "episode", basis: "reported" } }) } })[ko.detail.metadata.runtime]).toBe(t("detail.metadata.episodeRuntime", { minutes: 24 }));
  });

  test("에피소드 하나에서 본 러닝타임 → 행 없음", () => {
    // One episode's runtime may not be the others', so the series shows none.
    expect(rows(t, { media_type: "tv", catalog: { screen: screen({ runtime: { minutes: 56, scope: "episode", basis: "sample" } }) } })).not.toHaveProperty(ko.detail.metadata.runtime);
  });

  test("원어 → 언어 행, 없으면 행 없음", () => {
    expect(rows(t, { catalog: { screen: screen({ original_language: "ko" }) } })[ko.detail.metadata.language]).toBe("한국어");
    expect(rows(t, { catalog: { screen: screen({}) } })).not.toHaveProperty(ko.detail.metadata.language);
  });

  test.each([
    ["tv", { code: "ongoing", source_text: "Returning Series" }, "방영 상태", ko.media.releaseStatuses.broadcast.ongoing],
    ["anime", { code: "hiatus", source_text: "HIATUS" }, "방영 상태", ko.media.releaseStatuses.broadcast.hiatus],
    ["movie", { code: "upcoming", source_text: "Post Production" }, "상태", ko.media.releaseStatuses.movie.upcoming],
    ["movie", { code: null, source_text: "Limbo" }, "상태", "Limbo"]
  ] as const)("%s 상태 %o → %s: %s", (media_type, status, label, value) => {
    expect(rows(t, { media_type, catalog: { screen: screen({ status }) } })[label]).toBe(value);
  });

  test("상태 없음 → 행 없음", () => {
    expect(rows(t, { media_type: "tv", catalog: { screen: screen({}) } })).not.toHaveProperty(ko.detail.metadata.broadcastStatus);
  });

  describe("AniList 방영 정보", () => {
    const shown = () => rows(t, { media_type: "anime", provider: "anilist", release_year: 2024, catalog: {
      screen: screen({
        format: "TV", broadcast_season: { quarter: "SPRING", year: 2024 }, episode_count: 12,
        released_at: { value: "2024-04", precision: "month", basis: "reported" }, ended_at: { value: "2024-06-28", precision: "day", basis: "reported" }
      }),
      overview: { description: null, genres: [], source_material: "LIGHT_NOVEL", rating: { value: 82, scale: 100 } }
    } });

    test.each([
      [ko.detail.metadata.broadcastStart, "2024-04"], [ko.detail.metadata.broadcastEnd, "2024-06-28"], [ko.media.formats.season, `2024 ${ko.media.seasons.spring}`], [ko.detail.metadata.format, ko.media.formats.tv],
      [ko.detail.metadata.original, ko.media.sources.lightNovel], [ko.media.formats.episode, "12"], [ko.detail.metadata.averageScore, "8.2 / 10"]
    ])("%s → %s", (label, value) => {
      expect(shown()[label]).toBe(value);
    });
  });

  test("TMDB → 형식 행 없음, 방영 시작은 연도", () => {
    const shown = rows(t, { media_type: "tv", release_year: 2020, catalog: { screen: screen({}) } });
    expect(shown).not.toHaveProperty(ko.detail.metadata.format);
    expect(shown[ko.detail.metadata.broadcastStart]).toBe("2020");
  });
});

describe("게임 행", () => {
  test("플랫폼/에디션", () => {
    expect(rows(t, { media_type: "game", provider: "igdb", catalog: { game: game({ platforms: ["PC", "Switch"], version_title: "디럭스 에디션" }) } }))
      .toMatchObject({ [ko.detail.metadata.platforms]: "PC, Switch", [ko.detail.metadata.edition]: "디럭스 에디션" });
  });

  test.each([
    [{ code: "ongoing", source_text: "Early Access" }, "앞서 해보기"],
    [{ code: null, source_text: "Delisted" }, "Delisted"]
  ] as const)("출시 상태 %o → %s", (status, value) => {
    expect(rows(t, { media_type: "game", provider: "igdb", catalog: { game: game({ status }) } })[ko.detail.metadata.releaseStatus]).toBe(value);
  });

  const times = (fields: Partial<NonNullable<ReturnType<typeof game>["time_to_beat"]>>) =>
    game({ time_to_beat: { hastily_seconds: null, normally_seconds: null, completely_seconds: null, sample_count: 4, basis: "reported", ...fields } });

  test.each([
    ["시간 없음", game({}), false],
    ["모든 칸이 빔", times({}), false],
    ["1시간 미만", times({ hastily_seconds: 60, sample_count: 1 }), false],
    ["보통 1시간", times({ normally_seconds: 3600 }), true]
  ])("플레이 시간 섹션: %s → %s", (_, facts, shown) => {
    expect(hasGameTimeToBeat(facts)).toBe(shown);
  });
});

describe("만화/책 행", () => {
  test("AniList 소설 → 연재 상태/형식/출간 시작", () => {
    const shown = rows(t, { media_type: "manga", classification: { effective: "book" }, provider: "anilist", catalog: { publication: {
      first_published_at: { value: "2026-01-01", precision: "day", basis: "reported" },
      status: { code: "ongoing", source_text: "RELEASING" }, work_format: "NOVEL"
    } } });
    expect(shown).toMatchObject({ [ko.detail.metadata.serialStatus]: ko.media.releaseStatuses.serial.ongoing, [ko.detail.metadata.format]: ko.media.formats.novel });
    expect(shown).toHaveProperty(ko.detail.metadata.publicationStart);
    expect(Object.keys(shown).some((label) => label.includes("방영"))).toBe(false);
  });

  test("책 판본 → 제본/판매 상태, 형식 행 없음", () => {
    const shown = rows(t, { media_type: "book", provider: "yes24", catalog: { publication: { edition: { format: "print", binding: "양장본", availability: "품절" } } } });
    expect(shown).toMatchObject({ [ko.detail.metadata.medium]: ko.detail.metadata.mediums.print, [ko.detail.metadata.binding]: "양장본", [ko.detail.metadata.availability]: "품절" });
    expect(shown).not.toHaveProperty(ko.detail.metadata.format);
  });

  test("판본 매체: Plot 키는 화면 언어, 제공자 고유 값은 그대로", () => {
    const medium = (format: string) => rows(t, { media_type: "book", provider: "open-library", catalog: { publication: { edition: { format } } } })[ko.detail.metadata.medium];
    expect(medium("ebook")).toBe(ko.detail.metadata.mediums.ebook);
    expect(medium("Audiobook")).toBe("Audiobook");
  });
});

test.each<MediaCategory>(["book", "manga", "game", "movie", "tv"])("정보 없는 %s → 빈 값/0 행 없음", (media_type) => {
  expect(Object.values(rows(t, { media_type, provider: "" }))).not.toEqual(expect.arrayContaining(["", "null", "undefined", "NaN", "0"]));
});
