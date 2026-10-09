import { faWandMagicSparkles } from "@fortawesome/free-solid-svg-icons";

import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

/** The list screen's smart-list wand, beside a list's name where smart and plain lists sit together. */
export function SmartListMark() {
  return (
    <span aria-label="스마트 리스트" className="smartListMark" role="img" title="스마트 리스트">
      <FontAwesomeIcon icon={faWandMagicSparkles} />
    </span>
  );
}
