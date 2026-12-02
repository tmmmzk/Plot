import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getCharacterDetail } from "../src/api/catalog";
import { getItemCredits } from "../src/api/library";
import { CharacterSection } from "../src/features/detail/CharacterSection";
import type { CreditListSource } from "../src/features/detail/CreditDialog";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { CatalogCredits, CharacterDetail, CreditPage, PersonDetail } from "../src/types/media";
import { endInView } from "./endInView";
import { character, credits, entity, performance, performer } from "./factories";

vi.mock("../src/api/catalog", async (original) => ({ ...await original<typeof import("../src/api/catalog")>(), getCharacterDetail: vi.fn(), getCatalogCredits: vi.fn() }));
vi.mock("../src/api/library", () => ({ getItemCredits: vi.fn() }));

const tmdbWork: CreditListSource = { kind: "library", mediaId: 1, work: { provider: "tmdb", id: "1", url: "https://www.themoviedb.org/tv/1" } };
const anilistWork = (url: string): CreditListSource => ({ kind: "library", mediaId: 1, work: { provider: "anilist", id: "1", url } });

function show(cast: CatalogCredits, { source = tmdbWork, voices = true, client = new QueryClient({ defaultOptions: { queries: { retry: false } } }) } = {}) {
  render(
    <QueryClientProvider client={client}>
      <CharacterSection credits={cast} onOpenRelated={() => {}} preferences={{ ...defaultPreferences, show_voice_actor_info: voices }} source={source} />
    </QueryClientProvider>
  );
}
const cards = (container: HTMLElement = document.body) => within(container).queryAllByTestId("credit-card");

beforeEach(() => {
  vi.mocked(getCharacterDetail).mockReset();
  vi.mocked(getItemCredits).mockReset();
});

describe("출연진 상세 창", () => {
  test("캐릭터 → 성우 여럿의 원어 이름과 링크, 연도 없는 생일, 나이", async () => {
    const voice = (name: string, id: string, native_name: string | null) =>
      performance(entity(name, { id, provider: "anilist", native_name, external_url: `https://anilist.co/staff/${id}` }), "주인공", { performance_type: "voice" });
    const hero = entity("주인공", { id: "10", provider: "anilist", type: "character" });
    const detail: CharacterDetail = {
      entity_type: "character", ref: hero.ref!, name: "주인공", native_name: "主人公", alternative_names: [], description: null, gender: null,
      birth_date: { value: "--05-03", precision: "month_day", basis: "reported" }, age: "17", height: null, blood_type: null, image_url: null, external_url: null, appearances: []
    };
    vi.mocked(getCharacterDetail).mockResolvedValue(detail);
    show(credits({ characters: [character(hero, [voice("성우 A", "20", "声優A"), voice("성우 B", "21", null)])] }));
    await userEvent.click(cards()[0]);
    const dialog = await screen.findByRole("dialog", { name: "주인공" });
    expect(await within(dialog).findByRole("link", { name: /성우 A/ })).toHaveAttribute("href", "https://anilist.co/staff/20");
    expect(dialog).toHaveTextContent("声優A");
    expect(dialog).toHaveTextContent("성우 B");
    expect(dialog).toHaveTextContent(`${ko.detail.credits.birthday}05-03`);
    expect(dialog).toHaveTextContent(t("detail.credits.years", { age: 17 }));
  });

  test("배우 → 이 작품의 배역을 정보 행에 함께, 나이는 생년월일로", async () => {
    const actor = entity("배우", { id: "1" });
    const detail: PersonDetail = {
      entity_type: "person", ref: actor.ref!, name: "배우", image_url: null, description: "소개", occupations: ["Acting"], gender: "Male",
      birth_date: { value: "1980-04-02", precision: "day", basis: "reported" }, death_date: null, home_town: null, external_url: null, appearances: []
    };
    vi.mocked(getCharacterDetail).mockResolvedValue(detail);
    show(credits({ performers: [performer(actor, ["첫 배역", "둘째 배역"], { episode_count: 8 })] }), { voices: false });
    await userEvent.click(cards()[0]);
    const dialog = await screen.findByRole("dialog", { name: "배우" });
    await within(dialog).findByText(ko.detail.credits.male);
    expect(dialog).toHaveTextContent(`${ko.detail.credits.characterRole}첫 배역 (${t("detail.credits.episodes", { count: 8 })})둘째 배역 (${t("detail.credits.episodes", { count: 8 })})${ko.detail.credits.occupations}`);
    expect(dialog).toHaveTextContent(`${ko.detail.credits.birthDate}1980-04-02`);
    expect(dialog).toHaveTextContent(new RegExp(`${ko.detail.credits.age}${t("detail.credits.years", { age: "\\d+" })}`));
    expect(dialog).not.toHaveTextContent("성우");
  });
});

test("AniList 성우 → 상세 창 대신 AniList 링크", () => {
  const voiceActor = entity("성우", { id: "20", provider: "anilist", external_url: "https://anilist.co/staff/20" });
  show(credits({ performers: [performer(voiceActor, ["주인공"], { performance_type: "voice" })] }));
  expect(cards()[0]).toHaveAttribute("href", "https://anilist.co/staff/20");
});

describe("전체 보기", () => {
  const actor = (id: string, role: string) => performer(entity(`배우 ${id}`, { id }), [role]);

  test("TMDB → 같은 창에서 목록 → 상세 → 뒤로 목록", async () => {
    vi.mocked(getItemCredits).mockResolvedValue({ items: [actor("1", "첫 배역"), actor("2", "둘째 배역"), actor("3", "셋째 배역")], next: null, state: "complete" });
    vi.mocked(getCharacterDetail).mockResolvedValue({
      entity_type: "person", ref: { provider: "tmdb", entity_type: "person", provider_id: "3" }, name: "배우 3", image_url: null, description: null,
      occupations: [], gender: null, birth_date: null, death_date: null, home_town: null, external_url: null, appearances: []
    });
    show(credits({ performers: [actor("1", "첫 배역")], performerTotal: 60 }));
    expect(cards()).toHaveLength(1);

    await userEvent.click(screen.getAllByRole("button", { name: new RegExp(ko.detail.credits.viewAll) })[0]);
    const dialog = await screen.findByRole("dialog", { name: ko.detail.credits.cast });
    await within(dialog).findByText("셋째 배역");
    expect(cards(dialog)).toHaveLength(3);

    await userEvent.click(cards(dialog)[2]);
    expect(await screen.findByRole("dialog", { name: "배우 3" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: ko.common.dialogFrame.back }));
    expect(await screen.findByRole("dialog", { name: ko.detail.credits.cast })).toBeInTheDocument();
    expect(cards(screen.getByRole("dialog"))).toHaveLength(3);
  });

  const openAll = async () => {
    await userEvent.click(screen.getAllByRole("button", { name: new RegExp(ko.detail.credits.viewAll) })[0]);
    return screen.findByRole("dialog", { name: ko.detail.credits.cast });
  };
  const askedFrom = () => vi.mocked(getItemCredits).mock.calls.map((call) => call[2]);

  test("끝이 보임 → 다음 페이지를 이어 받고, 실패하면 받은 카드 아래 다시 시도로 그 페이지만", async () => {
    endInView();
    vi.mocked(getItemCredits)
      .mockResolvedValueOnce({ items: [actor("1", "첫 배역")], next: "p2", state: "complete" })
      .mockRejectedValueOnce(new Error("출연진 서버 응답 없음"))
      .mockResolvedValueOnce({ items: [actor("2", "둘째 배역")], next: null, state: "complete" });
    show(credits({ performers: [actor("1", "첫 배역")], performerTotal: 60 }));
    const dialog = await openAll();

    expect(await within(dialog).findByText("출연진 서버 응답 없음")).toBeInTheDocument();
    expect(within(dialog).getByText("첫 배역")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: ko.app.retry }));
    await within(dialog).findByText("둘째 배역");
    expect(askedFrom()).toEqual(["", "p2", "p2"]);
  });

  test("끝이 계속 보임 → 페이지가 올 때마다 다음 페이지를 이어 받음", async () => {
    endInView();
    vi.mocked(getItemCredits)
      .mockResolvedValueOnce({ items: [actor("1", "첫 배역")], next: "p2", state: "complete" })
      .mockResolvedValueOnce({ items: [actor("2", "둘째 배역")], next: "p3", state: "complete" })
      .mockResolvedValueOnce({ items: [actor("3", "셋째 배역")], next: null, state: "complete" });
    show(credits({ performers: [actor("1", "첫 배역")], performerTotal: 60 }));
    const dialog = await openAll();

    await within(dialog).findByText("셋째 배역");
    expect(askedFrom()).toEqual(["", "p2", "p3"]);
  });

  test("다시 받다 실패 → 받은 카드 아래 다시 시도, 끝이 보여도 다음 페이지는 받지 않음", async () => {
    const scrollToEnd = endInView(false);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(getItemCredits).mockResolvedValueOnce({ items: [actor("1", "첫 배역")], next: "p2", state: "complete" });
    show(credits({ performers: [actor("1", "첫 배역")], performerTotal: 60 }), { client });
    const dialog = await openAll();
    await within(dialog).findByText("첫 배역");
    vi.mocked(getItemCredits).mockRejectedValueOnce(new Error("출연진 서버 응답 없음"));

    await client.invalidateQueries();
    expect(await within(dialog).findByText("출연진 서버 응답 없음")).toBeInTheDocument();
    await scrollToEnd();
    expect(within(dialog).getByText("첫 배역")).toBeInTheDocument();
    expect(askedFrom()).toEqual(["", ""]);

    // The retry reads the pages again, held while that read is on its way, then the end still in view reads on.
    let answerAgain!: (page: CreditPage) => void;
    vi.mocked(getItemCredits)
      .mockReturnValueOnce(new Promise((resolve) => { answerAgain = resolve; }))
      .mockResolvedValueOnce({ items: [actor("2", "둘째 배역")], next: null, state: "complete" });
    await userEvent.click(within(dialog).getByRole("button", { name: ko.app.retry }));
    expect(within(dialog).getByRole("button", { name: ko.app.retry })).toBeDisabled();
    await act(async () => answerAgain({ items: [actor("1", "첫 배역")], next: "p2", state: "complete" }));
    await within(dialog).findByText("둘째 배역");
    expect(within(dialog).queryByText("출연진 서버 응답 없음") === null).toBe(true);
    expect(askedFrom()).toEqual(["", "", "", "p2"]);
  });

  test("AniList → 창 대신 AniList 캐릭터 탭 링크", () => {
    show(credits({ performers: [actor("1", "첫 배역")], performerTotal: 60 }), { source: anilistWork("https://anilist.co/anime/1") });
    expect(screen.queryByRole("button", { name: new RegExp(ko.detail.credits.viewAll) })).not.toBeInTheDocument();
    for (const link of screen.getAllByRole("link", { name: new RegExp(ko.detail.credits.viewAll) })) expect(link).toHaveAttribute("href", "https://anilist.co/anime/1/characters");
  });

  test("AniList 주소 없음 → 인원 수만", () => {
    show(credits({ performers: [actor("1", "첫 배역")], performerTotal: 60 }), { source: anilistWork("") });
    expect(screen.queryByRole("button", { name: new RegExp(ko.detail.credits.viewAll) })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: new RegExp(ko.detail.credits.viewAll) })).not.toBeInTheDocument();
    expect(screen.getByTestId("credit-count-person")).toHaveTextContent(t("detail.credits.count", { count: 60 }));
  });
});
