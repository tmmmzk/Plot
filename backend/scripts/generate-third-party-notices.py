#!/usr/bin/env python3
import argparse
import json
from pathlib import Path
import subprocess
import sys


BACKEND_DIRECTORY = Path(__file__).resolve().parent.parent
OUTPUT_PATH = BACKEND_DIRECTORY / "licenses" / "THIRD-PARTY-NOTICES.txt"
IGNORED_PACKAGES = (
    "pip",
    "setuptools",
    "wheel",
)
SEPARATOR = "=" * 80


def normalized_license_text(value: str) -> str:
    return "\n".join(line.rstrip() for line in value.strip().splitlines())


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate notices for installed Plot backend Python dependencies."
    )
    parser.add_argument(
        "--python",
        default=sys.executable,
        help="Python executable whose installed distributions should be inspected.",
    )
    return parser.parse_args()


def load_packages(target_python: str) -> list[dict[str, str]]:
    command = [
        sys.executable,
        "-m",
        "piplicenses",
        "--python",
        target_python,
        "--from=mixed",
        "--format=json",
        "--with-system",
        "--with-urls",
        "--with-license-file",
        "--with-notice-file",
        "--no-license-path",
        "--fail-on=UNKNOWN",
        "--ignore-packages",
        *IGNORED_PACKAGES,
    ]
    result = subprocess.run(command, check=True, capture_output=True, text=True)
    packages = json.loads(result.stdout)
    packages.sort(key=lambda item: (item["Name"].casefold(), item["Version"]))

    missing_license_text = [
        f'{item["Name"]}@{item["Version"]}'
        for item in packages
        if not item.get("LicenseText") or item["LicenseText"] == "UNKNOWN"
    ]
    if missing_license_text:
        names = ", ".join(missing_license_text)
        raise RuntimeError(f"Installed packages are missing license text: {names}")

    return packages


def render(packages: list[dict[str, str]]) -> str:
    header = """Plot backend third-party notices

This file is generated from the Python distributions installed by
backend/requirements.txt. Do not edit it manually.

It contains the license files shipped by the direct and transitive Python
dependencies used by the Plot backend. Package inclusion does not imply
endorsement. Python and operating-system components supplied by the official
base container image retain the license documentation distributed with that
image.
"""
    sections = []
    for item in packages:
        lines = [
            SEPARATOR,
            f'{item["Name"]}@{item["Version"]}',
            f'Declared license: {item["License"]}',
        ]
        if item.get("URL"):
            lines.append(f'Source: {item["URL"]}')
        lines.extend(("", "[LICENSE]", "", normalized_license_text(item["LicenseText"])))

        notice = item.get("NoticeText")
        if notice and notice != "UNKNOWN":
            lines.extend(("", "[NOTICE]", "", normalized_license_text(notice)))
        sections.append("\n".join(lines))

    return header + "\n" + "\n\n".join(sections) + "\n"


def main() -> None:
    args = parse_args()
    packages = load_packages(args.python)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(render(packages), encoding="utf-8")
    print(f"Generated notices for {len(packages)} backend Python packages.")


if __name__ == "__main__":
    main()
