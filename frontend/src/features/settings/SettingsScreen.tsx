import { lazy, Suspense } from "react";

import type { SettingsTab } from "../../app/routing";
import { LoadingSpinner, PageHeading } from "../../components/ui";
import type { User } from "../../types/auth";
import type { UserPreferences } from "../../types/preferences";
import { AccountSettings } from "./AccountSettings";
import { AdvancedSettings } from "./AdvancedSettings";
import { GeneralSettings } from "./GeneralSettings";
import { InfoSettings } from "./InfoSettings";
import { ProviderSettings } from "./ProviderSettings";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";

const AdminUsersPanel = lazy(() => import("./admin/AdminUsers"));
const NotificationSettingsPanel = lazy(() => import("./NotificationSettings"));

const settingsTabs: Array<{ key: SettingsTab; label: string; staffOnly?: boolean }> = [
  { key: "account", label: "계정" },
  { key: "general", label: "일반" },
  { key: "notifications", label: "알림" },
  { key: "users", label: "사용자", staffOnly: true },
  { key: "providers", label: "제공자", staffOnly: true },
  { key: "advanced", label: "고급" },
  { key: "info", label: "정보" }
];

export function SettingsScreen({
  activeTab,
  onTabChange,
  preferences,
  user
}: {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  preferences: UserPreferences;
  user: User;
}) {
  return (
    <section className={cx("pageScreen", "utilityPage", "utilityScreen", settingsStyles.page)}>
      <PageHeading title="설정" />
      <div className={settingsStyles.layout}>
        <nav aria-label="설정 분류" className={settingsStyles.tabs}>
          {settingsTabs
            .filter((tab) => !tab.staffOnly || user.is_staff)
            .map((tab) => (
              <button
                className={activeTab === tab.key ? settingsStyles.active : ""}
                key={tab.key}
                onClick={() => onTabChange(tab.key)}
                type="button"
              >
                {tab.label}
              </button>
            ))}
        </nav>
        <div className={settingsStyles.content} data-settings-content="">
          {activeTab === "account" && <AccountSettings preferences={preferences} user={user} />}
          {activeTab === "general" && <GeneralSettings preferences={preferences} user={user} />}
          {activeTab === "notifications" && (
            <Suspense fallback={<SectionLoading label="알림 설정을 불러오는 중입니다" />}>
              <NotificationSettingsPanel />
            </Suspense>
          )}
          {activeTab === "users" && user.is_staff && (
            <Suspense fallback={<SectionLoading label="사용자 관리 화면을 불러오는 중입니다" />}>
              <AdminUsersPanel currentUser={user} />
            </Suspense>
          )}
          {activeTab === "providers" && user.is_staff && <ProviderSettings />}
          {activeTab === "advanced" && <AdvancedSettings />}
          {activeTab === "info" && <InfoSettings />}
        </div>
      </div>
    </section>
  );
}

function SectionLoading({ label }: { label: string }) {
  return (
    <div className="sectionLoading">
      <LoadingSpinner label={label} />
    </div>
  );
}
