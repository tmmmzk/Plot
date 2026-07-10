import { useState } from "react";

import { providerRepository } from "../data/providerRepository";
import type { ProviderConfig } from "../types";

export function useProviders() {
  const [providers, setProviders] = useState<ProviderConfig[]>(providerRepository.load);

  const commit = (update: (current: ProviderConfig[]) => ProviderConfig[]) => {
    setProviders((current) => {
      const next = update(current);
      providerRepository.save(next);
      return next;
    });
  };

  const updateProvider = (providerKey: string, patch: Partial<ProviderConfig>) => {
    commit((current) =>
      current.map((provider) => {
        if (provider.key !== providerKey) {
          return provider;
        }
        const next = { ...provider, ...patch };
        if (patch.enabled === false) {
          return { ...next, health: "disabled", healthMessage: "Provider가 비활성화되어 있습니다" };
        }
        if (patch.enabled === true || patch.credentialsConfigured !== undefined) {
          return { ...next, health: "unknown", healthMessage: "설정 변경 후 상태 확인이 필요합니다", lastCheckedAt: null };
        }
        return next;
      })
    );
  };

  const healthcheckProvider = (providerKey: string) => {
    commit((current) =>
      current.map((provider) => {
        if (provider.key !== providerKey) {
          return provider;
        }
        const now = new Date().toISOString();
        if (!provider.enabled) {
          return { ...provider, health: "disabled", healthMessage: "Provider가 비활성화되어 있습니다", lastCheckedAt: now };
        }
        if (provider.credentialsRequired && !provider.credentialsConfigured) {
          return { ...provider, health: "unhealthy", healthMessage: "인증 정보가 필요합니다", lastCheckedAt: now };
        }
        return { ...provider, health: "healthy", healthMessage: "Provider를 사용할 수 있습니다", lastCheckedAt: now };
      })
    );
  };

  return { providers, updateProvider, healthcheckProvider };
}
