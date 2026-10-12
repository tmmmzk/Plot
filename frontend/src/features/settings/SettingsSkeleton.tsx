import { LoadingAnnouncement, SkeletonBlock } from "../../components/ui/Skeleton";
import settingsStyles from "./settings.module.css";
import providerStyles from "./provider-settings.module.css";

export function ManagedUsersSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul aria-busy="true" className={[settingsStyles.managedUserList, "managedUsersSkeleton", "skeletonRegion"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>사용자 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <li className={settingsStyles.managedUserRow} key={index}>
          <SkeletonBlock className={settingsStyles.managedUserAvatar} />
          <div className={settingsStyles.managedUserIdentity}>
            <div className={settingsStyles.managedUserNameLine}>
              <SkeletonBlock className="managedUserSkeletonName" />
              <SkeletonBlock className="managedUserSkeletonBadge" />
            </div>
            <SkeletonBlock className="managedUserSkeletonEmail" />
            <SkeletonBlock className="managedUserSkeletonLogin" />
          </div>
          <SkeletonBlock className="managedUserSkeletonAction" />
        </li>
      ))}
    </ul>
  );
}

export function ProvidersSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-busy="true" className={[providerStyles.list, "providersSkeleton", "skeletonRegion"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>제공자 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <article className={providerStyles.row} key={index}>
          <header>
            <div className={providerStyles.identity}>
              <SkeletonBlock className="providerSkeletonName" />
              <SkeletonBlock className="providerSkeletonMeta" />
            </div>
            <div className={providerStyles.headerActions}>
              <SkeletonBlock className="providerSkeletonManage" />
              <SkeletonBlock className="providerSkeletonSwitch" />
            </div>
          </header>
        </article>
      ))}
    </div>
  );
}

export function SecuritySummarySkeleton() {
  return (
    <div aria-busy="true" className="securitySummarySkeleton skeletonRegion">
      <LoadingAnnouncement>보안 설정을 불러오는 중입니다</LoadingAnnouncement>
      <SkeletonBlock className="securitySkeletonText" />
      <div className={settingsStyles.securitySectionActions}><SkeletonBlock className="securitySkeletonButton" /></div>
    </div>
  );
}

export function PasskeyListSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div aria-busy="true" className={[settingsStyles.passkeyList, "passkeyListSkeleton", "skeletonRegion"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>패스키 목록을 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: rows }, (_, index) => (
        <div className={settingsStyles.passkeyRow} key={index}>
          <div>
            <SkeletonBlock className="passkeySkeletonName" />
            <SkeletonBlock className="passkeySkeletonMeta" />
          </div>
          <SkeletonBlock className="passkeySkeletonAction" />
        </div>
      ))}
    </div>
  );
}

export function AuthPostersSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div aria-busy="true" className={[settingsStyles.authPosterSelectedGrid, settingsStyles.authPostersSkeleton, "skeletonRegion"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>로그인 포스터를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className={settingsStyles.authPosterSelectedItem} key={index} />)}
    </div>
  );
}

export function AuthPosterPickerSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div aria-busy="true" className={[settingsStyles.authPosterPickerGrid, "authPosterPickerSkeleton", "skeletonRegion"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>인기 포스터를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <div className={settingsStyles.authPosterPreview} key={index}>
          <SkeletonBlock className="authPosterPickerSkeletonArtwork" />
          <span className={settingsStyles.authPosterPreviewCopy}>
            <SkeletonBlock className="authPosterPickerSkeletonTitle" />
            <SkeletonBlock className="authPosterPickerSkeletonMeta" />
          </span>
        </div>
      ))}
    </div>
  );
}
