import { faUser } from "@fortawesome/free-solid-svg-icons";

import { FontAwesomeIcon } from "./FontAwesomeIcon";
import { cx } from "../../lib/cx";
import styles from "./user-avatar.module.css";

// The account picture, or the name's first letter when there is none.
export function UserAvatar({ avatar, className, username }: { avatar: string; className?: string; username: string }) {
  return (
    <span className={cx(styles.avatar, className)}>
      {avatar ? <img alt="" src={avatar} /> : username ? <span>{username.slice(0, 1).toUpperCase()}</span> : <FontAwesomeIcon icon={faUser} />}
    </span>
  );
}
