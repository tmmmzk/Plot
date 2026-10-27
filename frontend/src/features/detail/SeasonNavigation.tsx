import { Select } from "../../components/ui";
import { SkeletonBlock } from "../../components/ui/Skeleton";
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

  return (
    <nav aria-label="시즌 이동" className={styles.navigation}>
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
    </nav>
  );
}

export function SeasonNavigationSkeleton() {
  return <SkeletonBlock className={styles.skeleton} />;
}
