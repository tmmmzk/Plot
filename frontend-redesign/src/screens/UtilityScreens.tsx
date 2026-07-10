import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRightFromBracket, faLink, faRotate } from "@fortawesome/free-solid-svg-icons";

import { PageHeading } from "../components/MediaCards";
import { mediaTypeLabel, mediaTypes } from "../constants";
import type { AppPreferences, MediaType, ProviderConfig } from "../types";

export function SettingsScreen({
  preferences,
  providers,
  onChange,
  onHealthcheckProvider,
  onUpdateProvider
}: {
  preferences: AppPreferences;
  providers: ProviderConfig[];
  onChange: (patch: Partial<AppPreferences>) => void;
  onHealthcheckProvider: (providerKey: string) => void;
  onUpdateProvider: (providerKey: string, patch: Partial<ProviderConfig>) => void;
}) {
  return (
    <section className="pageScreen utilityScreen">
      <PageHeading title="설정" />
      <section className="settingsGroup">
        <h2>검색</h2>
        <label className="settingRow">
          <span>
            <strong>기본 검색 범위</strong>
            <em>홈과 통계 화면에서 사용할 범위</em>
          </span>
          <select value={preferences.defaultSearchType} onChange={(event) => onChange({ defaultSearchType: event.target.value as MediaType | "" })}>
            <option value="">전체</option>
            {mediaTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select>
        </label>
        <ToggleSetting
          checked={preferences.motionEnabled}
          description="화면과 팝업의 전환 효과"
          label="애니메이션"
          onChange={(checked) => onChange({ motionEnabled: checked })}
        />
      </section>

      <section className="providerSettings">
        <div className="providerHeading">
          <h2>Provider</h2>
          <span>{providers.filter((provider) => provider.enabled).length}개 활성화</span>
        </div>
        <div className="providerList">
          {[...providers].sort((a, b) => a.priority - b.priority).map((provider) => (
            <ProviderRow
              key={provider.key}
              provider={provider}
              onHealthcheck={() => onHealthcheckProvider(provider.key)}
              onUpdate={(patch) => onUpdateProvider(provider.key, patch)}
            />
          ))}
        </div>
      </section>
    </section>
  );
}

function ProviderRow({
  provider,
  onHealthcheck,
  onUpdate
}: {
  provider: ProviderConfig;
  onHealthcheck: () => void;
  onUpdate: (patch: Partial<ProviderConfig>) => void;
}) {
  return (
    <article className="providerRow">
      <header>
        <div><strong>{provider.name}</strong><span>{provider.key}</span></div>
        <label className="providerToggle">
          <input
            aria-label={`${provider.name} ${provider.enabled ? "비활성화" : "활성화"}`}
            checked={provider.enabled}
            onChange={(event) => onUpdate({ enabled: event.target.checked })}
            type="checkbox"
          />
          <span aria-hidden="true" />
        </label>
      </header>
      <div className="providerMeta">
        {provider.mediaTypes.map((type) => <span key={type}>{mediaTypeLabel(type)}</span>)}
      </div>
      <div className="providerControls">
        <label>
          <span>우선순위</span>
          <input min="0" onChange={(event) => onUpdate({ priority: Math.max(0, Number(event.target.value) || 0) })} type="number" value={provider.priority} />
        </label>
        <label>
          <span>언어</span>
          <input
            onChange={(event) => onUpdate({ settings: { ...provider.settings, locale: event.target.value } })}
            placeholder="기본값"
            value={provider.settings.locale ?? ""}
          />
        </label>
      </div>
      <footer>
        <span className={`providerHealth health-${provider.health}`}>
          <i />
          {provider.healthMessage}
        </span>
        <div>
          {provider.credentialsRequired && (
            <button onClick={() => onUpdate({ credentialsConfigured: !provider.credentialsConfigured })} type="button">
              <FontAwesomeIcon icon={faLink} />
              {provider.credentialsConfigured ? "인증 제거" : "인증 등록"}
            </button>
          )}
          <button onClick={onHealthcheck} type="button"><FontAwesomeIcon icon={faRotate} />상태 확인</button>
        </div>
      </footer>
    </article>
  );
}

function ToggleSetting({ checked, description, label, onChange }: { checked: boolean; description: string; label: string; onChange: (checked: boolean) => void }) {
  return (
    <label className="settingRow toggleSetting">
      <span><strong>{label}</strong><em>{description}</em></span>
      <input checked={checked} onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span className="toggleVisual" aria-hidden="true" />
    </label>
  );
}

export function LogoutScreen({ onCancel, onLogout }: { onCancel: () => void; onLogout: () => void }) {
  return (
    <section className="pageScreen utilityScreen">
      <PageHeading title="로그아웃" />
      <section className="logoutPanel">
        <div><h2>Trackit에서 로그아웃할까요?</h2><p>이 브라우저에 저장된 라이브러리와 설정은 유지됩니다.</p></div>
        <div className="logoutActions">
          <button onClick={onCancel} type="button">취소</button>
          <button className="logoutConfirm" onClick={onLogout} type="button"><FontAwesomeIcon icon={faArrowRightFromBracket} />로그아웃</button>
        </div>
      </section>
    </section>
  );
}

export function SignedOutScreen({ onReturn }: { onReturn: () => void }) {
  return <main className="signedOutScreen"><div><h1>Trackit</h1><p>로그아웃되었습니다.</p><button onClick={onReturn} type="button">다시 들어가기</button></div></main>;
}
