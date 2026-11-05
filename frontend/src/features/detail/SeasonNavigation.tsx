import { useT } from "../../i18n";
import { faCheck, faChevronDown } from "@fortawesome/free-solid-svg-icons";
import { type KeyboardEvent, useEffect, useRef } from "react";

import { ActionButton, Popover, usePopover } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import type { StructureGroup } from "../../types/library";
import { cx } from "../../lib/cx";
import { seasonNumberLabel } from "../../lib/mediaDefinitions";
import { seasonName } from "./seasonOverview";
import styles from "./SeasonNavigation.module.css";

export function SeasonNavigation({ groups, onChange, season, workTitles }: {
  groups: StructureGroup[];
  onChange: (season: string) => void;
  season: string;
  // The work's title and original title, which a season's name may only repeat.
  workTitles: (string | null)[];
}) {
  const t = useT();
  const popover = usePopover();
  const panelRef = useRef<HTMLDivElement>(null);
  const options = groups
    .filter((group): group is StructureGroup & { number: number } => group.number !== null)
    .sort((left, right) => left.number - right.number);
  const selected = options.find((group) => group.id === season);
  const names = new Map(options.map((group) => [group.id, seasonName(group, workTitles)]));
  const label = seasonNumberLabel(t, selected?.number ?? season);
  const canSwitch = options.length > 1;

  useEffect(() => {
    if (!popover.panel.open) return;
    const panel = panelRef.current;
    const current = panel?.querySelector<HTMLButtonElement>('[aria-current="page"]')
      ?? panel?.querySelector<HTMLButtonElement>("button");
    current?.focus();
  }, [popover.panel.open]);

  const moveFocus = (event: KeyboardEvent<HTMLUListElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <nav aria-label={t("detail.season.navigation")} className={styles.navigation} data-season-navigation-open={popover.mounted || undefined}>
      <div className={styles.anchor} {...popover.root}>
        <ActionButton {...popover.button} aria-label={t("detail.season.selection", { label })} className={styles.trigger} disabled={!canSwitch} variant="text">
          <span>{label}</span>
          {/* Always there, so the picker keeps its width when the seasons arrive and the heading stays put. */}
          <FontAwesomeIcon className={cx(styles.chevron, !canSwitch && styles.chevronHidden)} icon={faChevronDown} />
        </ActionButton>
        {popover.mounted && (
          <Popover className={styles.menu} label={t("detail.season.select")} panel={popover.panel} panelRef={panelRef}>
            <ul className={styles.options} onKeyDown={moveFocus}>
              {options.map((group) => (
                <li key={group.id}>
                  <button aria-current={group.id === season ? "page" : undefined}
                    // Read apart, so "시즌 2" and "1부" are not heard as "시즌 21부".
                    aria-label={[seasonNumberLabel(t, group.number), names.get(group.id)].filter(Boolean).join(", ")}
                    className={styles.option} onClick={() => {
                    popover.panel.onClose(true);
                    if (group.id !== season) onChange(group.id);
                  }} type="button">
                    <span className={styles.optionText}>
                      <span>{seasonNumberLabel(t, group.number)}</span>
                      {names.get(group.id) && <span className={styles.optionName}>{names.get(group.id)}</span>}
                    </span>
                    {group.id === season && <FontAwesomeIcon className={styles.check} icon={faCheck} />}
                  </button>
                </li>
              ))}
            </ul>
          </Popover>
        )}
      </div>
    </nav>
  );
}
