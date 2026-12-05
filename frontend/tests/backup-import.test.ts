import { describe, expect, test } from "vitest";

import { backupFileSizeError } from "../src/api/auth";
import { ko } from "../src/i18n/ko";

function backup(size: number) {
  const file = new File(["{}"], "backup.json", { type: "application/json" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("백업 파일 크기", () => {
  test("서버 한도 이하 → 통과, 내용은 서버가 판단", () => {
    expect(backupFileSizeError(backup(0))).toBeUndefined();
    expect(backupFileSizeError(backup(25 * 1024 * 1024))).toBeUndefined();
  });

  test("서버 한도 초과 → 서버와 같은 문구", () => {
    expect(backupFileSizeError(backup(25 * 1024 * 1024 + 1))).toBe(ko.apiErrors.backup_file_too_large.replace("{max_mb}", "25"));
  });
});
