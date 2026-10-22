import { describe, expect, test } from "vitest";

import { ACTIVE_MEDIA_CACHE_TTL_MS, MEDIA_GC_TIME_MS, STABLE_MEDIA_CACHE_TTL_MS, catalogCacheTtl } from "../src/lib/cache";
import { emptyCatalog } from "../src/lib/mediaDefinitions";
import type { ReleaseCode } from "../src/types/media";

// Browser timers hold at most 2^31 - 1 ms (about 24.8 days); a longer one fires at once.
const LONGEST_TIMER_MS = 2 ** 31 - 1;

test("작품 상세 보관 시간 → 브라우저 타이머 상한 안", () => {
  // A 30-day gcTime once dropped a work's details the moment its screen closed.
  expect(MEDIA_GC_TIME_MS).toBeLessThanOrEqual(LONGEST_TIMER_MS);
});

describe("게임 정보 캐시", () => {
  const game = (code: ReleaseCode | null) => ({
    ...emptyCatalog, game: { game_type: null, platforms: [], released_at: null, time_to_beat: null, version_title: null, status: code ? { code, source_text: code } : null }
  });

  test.each(["finished", "cancelled"] as const)("출시 상태 %s → 끝난 작품만큼 오래", (code) => {
    expect(catalogCacheTtl(game(code))).toBe(STABLE_MEDIA_CACHE_TTL_MS);
  });

  test("상태 모름 → 바뀌는 작품만큼", () => {
    expect(catalogCacheTtl(game(null))).toBe(ACTIVE_MEDIA_CACHE_TTL_MS);
  });
});
