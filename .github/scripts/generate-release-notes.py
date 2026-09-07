#!/usr/bin/env python3

from __future__ import annotations

import os
import re
import subprocess
import sys
from collections import OrderedDict


RELEASE_TAG = re.compile(r"v\d+\.\d+\.\d+")
CONVENTIONAL_SUBJECT = re.compile(
    r"^(?P<type>[a-zA-Z]+)(?:\([^)]+\))?(?P<breaking>!)?:\s*(?P<message>.+)$"
)
CATEGORY_BY_TYPE = {
    "feat": "새로운 기능",
    "fix": "오류 수정",
    "perf": "성능 개선",
    "refactor": "내부 개선",
    "build": "빌드 및 배포",
    "ci": "빌드 및 배포",
    "docs": "문서",
}
CATEGORY_ORDER = (
    "호환성 변경",
    "새로운 기능",
    "오류 수정",
    "성능 개선",
    "내부 개선",
    "빌드 및 배포",
    "문서",
    "기타 변경",
)


def git(*args: str) -> str:
    result = subprocess.run(
        ["git", *args],
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    )
    return result.stdout.strip()


def previous_release_tag(tag: str) -> str | None:
    try:
        result = subprocess.run(
            [
                "git",
                "describe",
                "--tags",
                "--match",
                "v[0-9]*.[0-9]*.[0-9]*",
                "--abbrev=0",
                f"{tag}^",
            ],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
    except subprocess.CalledProcessError:
        return None
    candidate = result.stdout.strip()
    return candidate if RELEASE_TAG.fullmatch(candidate) else None


def markdown_text(value: str) -> str:
    return value.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")


def release_notes(tag: str) -> str:
    previous_tag = previous_release_tag(tag)
    revision_range = f"{previous_tag}..{tag}" if previous_tag else tag
    records = git("log", "--no-merges", "--format=%H%x1f%s%x1e", revision_range)
    categories: OrderedDict[str, list[tuple[str, str]]] = OrderedDict(
        (category, []) for category in CATEGORY_ORDER
    )

    for record in records.split("\x1e"):
        record = record.strip()
        if not record:
            continue
        commit_hash, subject = record.split("\x1f", 1)
        match = CONVENTIONAL_SUBJECT.match(subject)
        if match:
            category = (
                "호환성 변경"
                if match.group("breaking")
                else CATEGORY_BY_TYPE.get(match.group("type").lower(), "기타 변경")
            )
            message = match.group("message")
        else:
            category = "기타 변경"
            message = subject
        categories[category].append((message, commit_hash))

    server_url = os.getenv("GITHUB_SERVER_URL", "https://github.com").rstrip("/")
    repository = os.getenv("GITHUB_REPOSITORY", "").strip("/")
    lines: list[str] = []
    for category, changes in categories.items():
        if not changes:
            continue
        lines.extend((f"## {category}", ""))
        for message, commit_hash in changes:
            short_hash = commit_hash[:7]
            commit_reference = (
                f"[{short_hash}]({server_url}/{repository}/commit/{commit_hash})"
                if repository
                else f"`{short_hash}`"
            )
            lines.append(f"- {markdown_text(message)} ({commit_reference})")
        lines.append("")

    if not lines:
        lines.extend(("이번 릴리즈에는 표시할 변경 사항이 없습니다.", ""))

    if previous_tag and repository:
        compare_url = f"{server_url}/{repository}/compare/{previous_tag}...{tag}"
        lines.append(f"**전체 변경 내역**: [{previous_tag}...{tag}]({compare_url})")

    return "\n".join(lines).rstrip() + "\n"


def main() -> None:
    if len(sys.argv) != 2 or not RELEASE_TAG.fullmatch(sys.argv[1]):
        raise SystemExit("usage: generate-release-notes.py vMAJOR.MINOR.PATCH")
    print(release_notes(sys.argv[1]), end="")


if __name__ == "__main__":
    main()
