import { ActionButton } from "../../components/ui";
import libraryStyles from "./library.module.css";

export function LibraryEmptyState({
  description = "둘러보기에서 작품을 찾아 라이브러리에 추가해 보세요.",
  onOpenDiscover,
  title = "아직 추가한 작품이 없어요"
}: {
  description?: string;
  onOpenDiscover: () => void;
  title?: string;
}) {
  return (
    <div className={libraryStyles.emptyState}>
      <div className={libraryStyles.emptyCopy}>
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      <ActionButton onClick={onOpenDiscover} variant="primary">둘러보기</ActionButton>
    </div>
  );
}
