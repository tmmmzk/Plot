import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { SkeletonBlock, SkeletonLine, SkeletonRegion } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";
import providerStyles from "./provider-settings.module.css";

export function ManagedUsersSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonRegion announce="사용자 목록을 불러오는 중입니다" as="ul" className={settingsStyles.managedUserList}>
      {Array.from({ length: rows }, (_, index) => (
        <li className={settingsStyles.managedUserRow} key={index}>
          <SkeletonBlock className={settingsStyles.managedUserAvatar} />
          <div className={settingsStyles.managedUserIdentity}>
            <div className={settingsStyles.managedUserNameLine}>
              <SkeletonLine as="strong" className={settingsStyles.managedUserSkeletonName} />
              <SkeletonBlock className={settingsStyles.managedUserSkeletonBadge} />
            </div>
            <SkeletonLine className={settingsStyles.managedUserSkeletonEmail} />
            <SkeletonLine as="small" className={settingsStyles.managedUserSkeletonLogin} />
          </div>
          <SkeletonBlock className={settingsStyles.managedUserSkeletonAction} />
        </li>
      ))}
    </SkeletonRegion>
  );
}

export function NotificationChannelsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <SkeletonRegion announce="알림 목록을 불러오는 중입니다" as="ul" className={notificationStyles.channelList}>
      {Array.from({ length: rows }, (_, index) => (
        <li className={notificationStyles.channelRow} key={index}>
          <div className={notificationStyles.channelIdentity}>
            <div className={notificationStyles.channelTitle}>
              <SkeletonLine as="strong" className={notificationStyles.channelSkeletonName} />
              <SkeletonLine as="small" className={notificationStyles.channelSkeletonDestination} />
            </div>
            <SkeletonLine className={cx(notificationStyles.timingSummary, notificationStyles.channelSkeletonTiming)} />
          </div>
          <SkeletonBlock className={notificationStyles.channelSkeletonAction} />
        </li>
      ))}
    </SkeletonRegion>
  );
}

export function ProvidersSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonRegion announce="제공자 목록을 불러오는 중입니다" className={providerStyles.list}>
      {Array.from({ length: rows }, (_, index) => (
        <article className={providerStyles.row} key={index}>
          <header>
            <div className={providerStyles.identity}>
              <SkeletonLine as="strong" className={providerStyles.providerSkeletonName} />
              <SkeletonLine className={providerStyles.providerSkeletonMeta} />
            </div>
            <div className={providerStyles.headerActions}>
              <SkeletonBlock className={providerStyles.providerSkeletonSwitch} />
            </div>
          </header>
        </article>
      ))}
    </SkeletonRegion>
  );
}

// The security section above it waits for the same answer and says so.
export function PasskeyListSkeleton({ rows = 1 }: { rows?: number }) {
  return (
    <SkeletonRegion className={settingsStyles.passkeyList}>
      {Array.from({ length: rows }, (_, index) => (
        <div className={settingsStyles.passkeyRow} key={index}>
          <div>
            <SkeletonLine as="strong" className={settingsStyles.passkeySkeletonName} />
            <SkeletonLine className={settingsStyles.passkeySkeletonMeta} />
          </div>
          <SkeletonBlock className={settingsStyles.passkeySkeletonAction} />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function AuthPostersSkeleton({ count = 12 }: { count?: number }) {
  return (
    <SkeletonRegion announce="로그인 포스터를 불러오는 중입니다" className={cx(settingsStyles.authPosterSelectedGrid, settingsStyles.authPostersSkeleton)}>
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className={settingsStyles.authPosterSelectedItem} key={index} />)}
    </SkeletonRegion>
  );
}

export function AuthPosterPickerSkeleton({ count = 12 }: { count?: number }) {
  return <PosterGridSkeleton className={settingsStyles.authPosterPickerGrid} compact count={count} slotClassName={settingsStyles.authPosterPickerSlot} />;
}
