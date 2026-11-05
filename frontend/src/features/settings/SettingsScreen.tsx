import { lazy, Suspense } from "react";

import { settingsTabs, type SettingsTab } from "../../app/settingsTabs";
import { LoadingState, PageHeading, PageScreen } from "../../components/ui";
import { useT } from "../../i18n";
import type { User } from "../../types/auth";
import type { UserPreferences } from "../../types/preferences";
import { AccountSettings } from "./AccountSettings";
import { DataSettings } from "./DataSettings";
import { GeneralSettings } from "./GeneralSettings";
import { InfoSettings } from "./InfoSettings";
import { ProviderSettings } from "./ProviderSettings";
import { SearchSourceSettings } from "./SearchSourceSettings";
import settingsStyles from "./settings.module.css";

const AdminUsersPanel = lazy(() => import("./admin/AdminUsers"));
const AuthPosterSettingsPanel = lazy(() => import("./admin/AuthPosterSettings"));
const NotificationSettingsPanel = lazy(() => import("./NotificationSettings"));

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
  const t = useT();
  const visibleTabs = settingsTabs.filter((tab) => tab.group !== "server" || user.is_staff);
  const tabGroups = visibleTabs.reduce<Array<typeof visibleTabs>>((groups, tab) => {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup?.[0].group === tab.group) lastGroup.push(tab);
    else groups.push([tab]);
    return groups;
  }, []);

  return (
    <PageScreen className={settingsStyles.page} utility>
      <PageHeading title="설정" />
      <div className={settingsStyles.layout}>
        <nav aria-label="설정 분류" className={settingsStyles.tabs}>
          {tabGroups.map((group) => (
            <div className={settingsStyles.tabGroup} key={group[0].group}>
              {group.map((tab) => (
                <button
                  className={activeTab === tab.key ? settingsStyles.active : ""}
                  key={tab.key}
                  onClick={() => onTabChange(tab.key)}
                  type="button"
                >
                  {t(`settings.tabs.${tab.key}`)}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className={settingsStyles.content}>
          {activeTab === "account" && <AccountSettings preferences={preferences} user={user} />}
          {activeTab === "general" && <GeneralSettings preferences={preferences} />}
          {activeTab === "search" && (
            <div className={settingsStyles.tabPanel}>
              <SearchSourceSettings preferences={preferences} />
            </div>
          )}
          {activeTab === "notifications" && (
            <Suspense fallback={<LoadingState label="알림 설정을 불러오는 중입니다" />}>
              <NotificationSettingsPanel />
            </Suspense>
          )}
          {activeTab === "data" && <DataSettings isStaff={user.is_staff} />}
          {activeTab === "users" && user.is_staff && (
            <Suspense fallback={<LoadingState label="사용자 관리 화면을 불러오는 중입니다" />}>
              <AdminUsersPanel currentUser={user} />
            </Suspense>
          )}
          {activeTab === "providers" && user.is_staff && <ProviderSettings />}
          {activeTab === "login-screen" && user.is_staff && (
            <div className={settingsStyles.tabPanel}>
              <Suspense fallback={<LoadingState label="로그인 화면 설정을 불러오는 중입니다" />}>
                <AuthPosterSettingsPanel />
              </Suspense>
            </div>
          )}
          {activeTab === "info" && <InfoSettings />}
        </div>
      </div>
    </PageScreen>
  );
}
