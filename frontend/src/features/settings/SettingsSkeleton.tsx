import { useT } from "../../i18n";
import { PosterGridSkeleton } from "../../components/poster/PosterSkeleton";
import { SkeletonBlock, SkeletonLine, SkeletonRegion } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";
import providerStyles from "./provider-settings.module.css";

export function ManagedUsersSkeleton() {
  const t = useT();
  return (
    <SkeletonRegion announce={t("settings.skeleton.loadingUsers")} as="ul" className={settingsStyles.managedUserList}>
      {Array.from({ length: 4 }, (_, index) => (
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

export function NotificationChannelsSkeleton() {
  const t = useT();
  return (
    <SkeletonRegion announce={t("settings.skeleton.loadingNotifications")} as="ul" className={notificationStyles.channelList}>
      {Array.from({ length: 2 }, (_, index) => (
        <li className={notificationStyles.channelRow} key={index}>
          <div className={notificationStyles.channelIdentity}>
            <div className={notificationStyles.channelTitle}>
              <SkeletonLine as="strong" className={notificationStyles.channelSkeletonName} />
              <SkeletonLine as="small" className={notificationStyles.channelSkeletonDestination} />
            </div>
          </div>
          <SkeletonBlock className={notificationStyles.channelSkeletonAction} />
        </li>
      ))}
    </SkeletonRegion>
  );
}

export function ProvidersSkeleton() {
  const t = useT();
  return (
    <SkeletonRegion announce={t("settings.skeleton.loadingProviders")} className={providerStyles.list}>
      {Array.from({ length: 8 }, (_, index) => (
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
export function PasskeyListSkeleton() {
  return (
    <SkeletonRegion className={settingsStyles.passkeyList}>
      <div className={settingsStyles.passkeyRow}>
        <div>
          <SkeletonLine as="strong" className={settingsStyles.passkeySkeletonName} />
          <SkeletonLine className={settingsStyles.passkeySkeletonMeta} />
        </div>
        <SkeletonBlock className={settingsStyles.passkeySkeletonAction} />
      </div>
    </SkeletonRegion>
  );
}

export function AuthPostersSkeleton() {
  const t = useT();
  return (
    <SkeletonRegion announce={t("settings.skeleton.loadingPosters")} className={cx(settingsStyles.authPosterSelectedGrid, settingsStyles.authPostersSkeleton)}>
      {Array.from({ length: 12 }, (_, index) => <SkeletonBlock className={settingsStyles.authPosterSelectedItem} key={index} />)}
    </SkeletonRegion>
  );
}

export function AuthPosterPickerSkeleton() {
  return <PosterGridSkeleton className={settingsStyles.authPosterPickerGrid} compact count={12} slotClassName={settingsStyles.authPosterPickerSlot} />;
}
