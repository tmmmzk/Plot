import type { ReactEventHandler } from "react";
import styles from "./HomeBackground.module.css";

export function HomeBackground({ onError, src }: { onError: ReactEventHandler<HTMLImageElement>; src: string }) {
  return <div aria-hidden="true" className={styles.background}>
    <img alt="" key={src} onError={onError} src={src} />
  </div>;
}
