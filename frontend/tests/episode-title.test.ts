import { expect, test } from "vitest";

import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { episodeTitle } from "../src/lib/mediaDefinitions";

test("이름 없는 회차 → 번호로, 번호도 없으면 '에피소드'", () => {
  expect(episodeTitle(t, { title: "The Return", number: 4 })).toBe("The Return");
  expect(episodeTitle(t, { title: "", number: 3 })).toBe(t("detail.structure.episode", { number: 3 }));
  expect(episodeTitle(t, { title: "", number: null })).toBe(ko.detail.structure.unnamedEpisode);
});
