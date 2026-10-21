import { describe, expect, test } from "vitest";

import { withParticle } from "../src/lib/korean";

describe("조사 고르기", () => {
  test.each([
    ["도서", "을", "도서를"],
    ["애니메이션", "을", "애니메이션을"],
    ["영화", "이", "영화가"],
    ["게임", "은", "게임은"],
    ["만화", "과", "만화와"],
    ["책장", "으로", "책장으로"],
    ["영화", "으로", "영화로"]
  ] as const)("받침: %s + %s → %s", (word, particle, expected) => {
    expect(withParticle(word, particle)).toBe(expected);
  });

  test("ㄹ 받침 + 으로 → 로", () => {
    expect(withParticle("서울", "으로")).toBe("서울로");
  });

  test.each([
    ["TV", "이", "TV가"],
    ["MCU", "을", "MCU를"],
    ["Film", "을", "Film을"],
    ["Mail", "으로", "Mail로"],
    ["2026", "을", "2026을"],
    ["시즌 2", "을", "시즌 2를"],
    ["시즌 3", "을", "시즌 3을"],
    ["7", "으로", "7로"],
    ["10", "으로", "10으로"]
  ] as const)("영문/숫자는 읽는 소리: %s + %s → %s", (word, particle, expected) => {
    expect(withParticle(word, particle)).toBe(expected);
  });
});
