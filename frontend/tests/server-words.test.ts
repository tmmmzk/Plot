import { afterEach, expect, test } from "vitest";

import { setLanguage, t } from "../src/i18n";
import { en } from "../src/i18n/en";
import { ko } from "../src/i18n/ko";
import { channelDestinationIdentifier } from "../src/features/settings/NotificationChannelDialog";
import { providerDisplayName } from "../src/lib/mediaDefinitions";
import type { NotificationChannel } from "../src/types/notifications";

afterEach(() => setLanguage("ko"));

const channel = (provider: string, destination_label: string) => ({ provider, destination_label }) as NotificationChannel;

test("알림 대상: '·' 뒤 식별자, Pushbullet은 예전 라벨이어도 화면 언어로 '모든 기기'", () => {
  expect(channelDestinationIdentifier(t, channel("discord", "Discord · …7890"))).toBe("…7890");
  expect(channelDestinationIdentifier(t, channel("pushbullet", "Pushbullet"))).toBe(ko.settings.notifications.allDevices);
  expect(channelDestinationIdentifier(t, channel("pushbullet", "Pushbullet · 모든 기기"))).toBe(ko.settings.notifications.allDevices);
});

test("제공자 이름: 사전에 있으면 화면 언어, 없으면 서버 이름", () => {
  setLanguage("en");
  expect(providerDisplayName(t, { provider_key: "national-library-korea", display_name: "국립중앙도서관" })).toBe(en.media.providers.nationalLibraryKorea);
  expect(providerDisplayName(t, { provider_key: "new-source", display_name: "New Source" })).toBe("New Source");
});
