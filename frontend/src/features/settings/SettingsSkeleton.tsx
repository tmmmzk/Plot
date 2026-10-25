import { LoadingAnnouncement, SkeletonBlock, SkeletonRegion } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";
import providerStyles from "./provider-settings.module.css";

export function ManagedUsersSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonRegion as="ul" className={settingsStyles.managedUserList}>
      <LoadingAnnouncement>사용자 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <li className={settingsStyles.managedUserRow} key={index}>
          <SkeletonBlock className={settingsStyles.managedUserAvatar} />
          <div className={settingsStyles.managedUserIdentity}>
            <div className={settingsStyles.managedUserNameLine}>
              <SkeletonBlock className={settingsStyles.managedUserSkeletonName} />
              <SkeletonBlock className={settingsStyles.managedUserSkeletonBadge} />
            </div>
            <SkeletonBlock className={settingsStyles.managedUserSkeletonEmail} />
            <SkeletonBlock className={settingsStyles.managedUserSkeletonLogin} />
          </div>
          <SkeletonBlock className={settingsStyles.managedUserSkeletonAction} />
        </li>
      ))}
    </SkeletonRegion>
  );
}

export function NotificationChannelsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <SkeletonRegion as="ul" className={notificationStyles.channelList}>
      <LoadingAnnouncement>알림 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <li className={notificationStyles.channelRow} key={index}>
          <div className={notificationStyles.channelIdentity}>
            <SkeletonBlock className={notificationStyles.channelSkeletonName} />
            <SkeletonBlock className={notificationStyles.channelSkeletonMeta} />
          </div>
          <SkeletonBlock className={notificationStyles.channelSkeletonAction} />
        </li>
      ))}
    </SkeletonRegion>
  );
}

export function ProvidersSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonRegion className={providerStyles.list}>
      <LoadingAnnouncement>제공자 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <article className={providerStyles.row} key={index}>
          <header>
            <div className={providerStyles.identity}>
              <SkeletonBlock className={providerStyles.providerSkeletonName} />
              <SkeletonBlock className={providerStyles.providerSkeletonMeta} />
            </div>
            <div className={providerStyles.headerActions}>
              <SkeletonBlock className={providerStyles.providerSkeletonManage} />
              <SkeletonBlock className={providerStyles.providerSkeletonSwitch} />
            </div>
          </header>
        </article>
      ))}
    </SkeletonRegion>
  );
}

export function SecuritySummarySkeleton() {
  return (
    <SkeletonRegion className={settingsStyles.securitySummarySkeleton}>
      <LoadingAnnouncement>보안 설정을 불러오는 중입니다</LoadingAnnouncement>
      <SkeletonBlock className={settingsStyles.securitySkeletonText} />
      <div className={settingsStyles.securitySectionActions}><SkeletonBlock className={settingsStyles.securitySkeletonButton} /></div>
    </SkeletonRegion>
  );
}

export function PasskeyListSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <SkeletonRegion className={settingsStyles.passkeyList}>
      <LoadingAnnouncement>패스키 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <div className={settingsStyles.passkeyRow} key={index}>
          <div>
            <SkeletonBlock className={settingsStyles.passkeySkeletonName} />
            <SkeletonBlock className={settingsStyles.passkeySkeletonMeta} />
          </div>
          <SkeletonBlock className={settingsStyles.passkeySkeletonAction} />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function AuthPostersSkeleton({ count = 12 }: { count?: number }) {
  return (
    <SkeletonRegion className={cx(settingsStyles.authPosterSelectedGrid, settingsStyles.authPostersSkeleton)}>
      <LoadingAnnouncement>로그인 포스터를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className={settingsStyles.authPosterSelectedItem} key={index} />)}
    </SkeletonRegion>
  );
}

export function AuthPosterPickerSkeleton({ count = 12 }: { count?: number }) {
  return (
    <SkeletonRegion className={settingsStyles.authPosterPickerGrid}>
      <LoadingAnnouncement>인기 포스터를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <div className={settingsStyles.authPosterPreview} key={index}>
          <SkeletonBlock className={settingsStyles.authPosterPickerSkeletonArtwork} />
          <span className={settingsStyles.authPosterPreviewCopy}>
            <SkeletonBlock className={settingsStyles.authPosterPickerSkeletonTitle} />
            <SkeletonBlock className={settingsStyles.authPosterPickerSkeletonMeta} />
          </span>
        </div>
      ))}
    </SkeletonRegion>
  );
}
