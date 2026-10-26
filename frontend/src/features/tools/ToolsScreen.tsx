import { faChevronRight, faTableCells } from "@fortawesome/free-solid-svg-icons";

import type { Tool } from "../../app/routing";
import { PageHeading, PageScreen } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import styles from "./tools.module.css";

const toolCards: Array<{ tool: Tool; title: string; description: string; icon: typeof faTableCells }> = [
  { tool: "collage", title: "콜라주", description: "작품 포스터를 격자로 모아 이미지로 저장합니다.", icon: faTableCells }
];

export function ToolsScreen({ onOpenTool }: { onOpenTool: (tool: Tool) => void }) {
  return (
    <PageScreen utility>
      <PageHeading title="도구" />
      <div className={styles.toolGrid}>
        {toolCards.map((card) => (
          <button className={styles.toolCard} key={card.tool} onClick={() => onOpenTool(card.tool)} type="button">
            <span className={styles.toolIcon}><FontAwesomeIcon icon={card.icon} /></span>
            <span className={styles.toolText}><strong>{card.title}</strong><span>{card.description}</span></span>
            <FontAwesomeIcon className={styles.toolChevron} icon={faChevronRight} />
          </button>
        ))}
      </div>
    </PageScreen>
  );
}
