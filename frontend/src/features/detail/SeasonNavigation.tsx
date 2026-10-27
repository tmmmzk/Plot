import { faChevronLeft, faChevronRight } from "@fortawesome/free-solid-svg-icons";

import { ActionButton, Select } from "../../components/ui";
import { SkeletonBlock } from "../../components/ui/Skeleton";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import type { StructureGroup } from "../../types/library";
import { seasonNumberLabel } from "./seasonOverview";
import styles from "./SeasonNavigation.module.css";

export function SeasonNavigation({ groups, onChange, season }: {
  groups: StructureGroup[];
  onChange: (season: string) => void;
  season: string;
}) {
  const options = groups
    .filter((group): group is StructureGroup & { number: number } => group.number !== null)
    .sort((left, right) => left.number - right.number);
  const index = options.findIndex((group) => group.id === season);
  const previous = index > 0 ? options[index - 1] : undefined;
  const next = index >= 0 ? options[index + 1] : undefined;

  return (
    <nav aria-label="시즌 이동" className={styles.navigation}>
      <ActionButton className={styles.arrow} disabled={!previous} aria-label="이전 시즌" onClick={() => previous && onChange(previous.id)}>
        <FontAwesomeIcon icon={faChevronLeft} />
      </ActionButton>
      <Select
        aria-label="시즌 선택"
        className={styles.select}
        disabled={options.length < 2}
        onChange={(event) => event.target.value !== season && onChange(event.target.value)}
        value={season}
      >
        {index < 0 && <option value={season}>{seasonNumberLabel(season)}</option>}
        {options.map((group) => <option key={group.id} value={group.id}>{seasonNumberLabel(group.number)}</option>)}
      </Select>
      <ActionButton className={styles.arrow} disabled={!next} aria-label="다음 시즌" onClick={() => next && onChange(next.id)}>
        <FontAwesomeIcon icon={faChevronRight} />
      </ActionButton>
    </nav>
  );
}

export function SeasonNavigationSkeleton() {
  return <SkeletonBlock className={styles.skeleton} />;
}
