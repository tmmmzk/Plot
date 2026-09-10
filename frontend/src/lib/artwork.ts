export const artworkConfig = {
  poster: { aspect: 2 / 3, height: 2400, label: "포스터", width: 1600 },
  backdrop: { aspect: 16 / 9, height: 1440, label: "배경", width: 2560 },
  homeBackground: { aspect: 2 / 1, height: 800, label: "홈 배경", width: 1600 }
} as const;
const acceptedImageTypes = ["image/png", "image/jpeg", "image/webp"];
const maximumFileSize = 15 * 1024 * 1024;

export function artworkSelectionError(file: File): string {
  if (!acceptedImageTypes.includes(file.type)) return "PNG, JPEG, WebP 이미지만 사용할 수 있습니다";
  if (file.size > maximumFileSize) return "15MB 이하 이미지를 선택해 주세요";
  if (!file.size) return "빈 이미지 파일은 사용할 수 없습니다";
  return "";
}
