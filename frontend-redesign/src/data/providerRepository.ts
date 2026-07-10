import type { ProviderConfig } from "../types";

const storageKey = "trackit.redesign.providers.v1";

const initialProviders: ProviderConfig[] = [
  {
    key: "tmdb",
    name: "TMDB",
    enabled: true,
    priority: 10,
    mediaTypes: ["movie", "tv"],
    capabilities: ["search", "details", "images", "episodes"],
    settings: { locale: "ko-KR", fallback_locale: "en-US" },
    credentialsRequired: true,
    credentialsConfigured: false,
    health: "unknown",
    healthMessage: "상태를 확인하지 않았습니다",
    lastCheckedAt: null
  },
  {
    key: "anilist",
    name: "AniList",
    enabled: true,
    priority: 20,
    mediaTypes: ["anime", "manga"],
    capabilities: ["search", "details", "progress_units"],
    settings: { locale: "en" },
    credentialsRequired: false,
    credentialsConfigured: true,
    health: "unknown",
    healthMessage: "상태를 확인하지 않았습니다",
    lastCheckedAt: null
  },
  {
    key: "igdb",
    name: "IGDB",
    enabled: true,
    priority: 30,
    mediaTypes: ["game"],
    capabilities: ["search", "details", "covers"],
    settings: {},
    credentialsRequired: true,
    credentialsConfigured: false,
    health: "unknown",
    healthMessage: "상태를 확인하지 않았습니다",
    lastCheckedAt: null
  },
  {
    key: "kakao-books",
    name: "Kakao Books",
    enabled: true,
    priority: 40,
    mediaTypes: ["book"],
    capabilities: ["search", "details"],
    settings: { locale: "ko-KR" },
    credentialsRequired: true,
    credentialsConfigured: false,
    health: "unknown",
    healthMessage: "상태를 확인하지 않았습니다",
    lastCheckedAt: null
  },
  {
    key: "naver-books",
    name: "Naver Books",
    enabled: true,
    priority: 50,
    mediaTypes: ["book"],
    capabilities: ["search", "details"],
    settings: { locale: "ko-KR" },
    credentialsRequired: true,
    credentialsConfigured: false,
    health: "unknown",
    healthMessage: "상태를 확인하지 않았습니다",
    lastCheckedAt: null
  },
  {
    key: "open-library",
    name: "Open Library",
    enabled: true,
    priority: 60,
    mediaTypes: ["book"],
    capabilities: ["search", "details", "covers"],
    settings: { locale: "en" },
    credentialsRequired: false,
    credentialsConfigured: true,
    health: "unknown",
    healthMessage: "상태를 확인하지 않았습니다",
    lastCheckedAt: null
  }
];

function cloneInitialProviders() {
  return JSON.parse(JSON.stringify(initialProviders)) as ProviderConfig[];
}

export const providerRepository = {
  load(): ProviderConfig[] {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as ProviderConfig[]) : cloneInitialProviders();
    } catch {
      return cloneInitialProviders();
    }
  },
  save(providers: ProviderConfig[]) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(providers));
    } catch {
      // Provider settings remain active for the current session.
    }
  }
};
