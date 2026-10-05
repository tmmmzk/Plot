"""Migrate title facts without treating display subtitles as provider facts.

Version 2 no longer keeps the display line a client sent when adding a work (`display_subtitle`):
responses show the original title, creators or platforms from their own fields. The old line stays in
`legacy` so a rollback can return it."""

import copy

from apps.media.contract import validate_contract_versions
from apps.providers.titles import original_title_source

TITLES_VERSION = 2


def ingest_titles(provider: str, media_type: str, current: str, metadata: dict, detail: dict) -> tuple[str, dict]:
    """Only trusted server responses can set an original title. Missing values retain verified facts."""
    validate_contract_versions(metadata)
    result = copy.deepcopy(metadata)
    value, checked = original_title_source(provider, media_type, detail)
    resolved = titles_resolved(metadata)
    result["contract_versions"] = {**result.get("contract_versions", {}), "titles": TITLES_VERSION}
    if not current and not checked and not resolved:
        result["original_title_pending"] = True
    else:
        result.pop("original_title_pending", None)
    return value or current, result


def titles_resolved(metadata: dict) -> bool:
    """Whether the original title is settled; version 2 changed only the display line, not the title."""
    return metadata.get("contract_versions", {}).get("titles") in {1, TITLES_VERSION} and not metadata.get("original_title_pending")


def _retire_display_subtitle(result: dict, subtitle: str) -> None:
    result.pop("display_subtitle", None)
    legacy = result.get("legacy", {})
    if not isinstance(legacy, dict):
        raise ValueError("Invalid legacy metadata")
    if subtitle:
        result["legacy"] = {**legacy, "display_subtitle": subtitle}


def downgrade_titles(metadata: dict) -> dict:
    """Undo version 2: the display line returns from legacy."""
    if metadata.get("contract_versions", {}).get("titles") != TITLES_VERSION:
        return metadata
    result = copy.deepcopy(metadata)
    legacy = result.get("legacy") if isinstance(result.get("legacy"), dict) else {}
    result["display_subtitle"] = legacy.pop("display_subtitle", "")
    if "legacy" in result and not legacy:
        result.pop("legacy")
    result["contract_versions"]["titles"] = 1
    return result


def migrate_titles(provider: str, media_type: str, current: str, metadata: dict) -> tuple[str, dict, str]:
    """Read legacy title evidence only during migration and backup conversion; never fetch a provider."""
    validate_contract_versions(metadata)
    if not isinstance(current, str) or len(current) > 255:
        raise ValueError("Invalid original title")
    subtitle = metadata.get("display_subtitle", current)
    if not isinstance(subtitle, str) or len(subtitle) > 255:
        raise ValueError("Invalid display subtitle")
    if "original_title_pending" in metadata and type(metadata["original_title_pending"]) is not bool:
        raise ValueError("Invalid original title enrichment state")
    version = metadata.get("contract_versions", {}).get("titles")
    if version == TITLES_VERSION:
        return current, metadata, "current"
    if version == 1:
        result = copy.deepcopy(metadata)
        _retire_display_subtitle(result, subtitle)
        result["contract_versions"] = {**result["contract_versions"], "titles": TITLES_VERSION}
        return current, result, "converted"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    # Manually supplied titles are already title facts, not an old provider's display subtitle.
    value = current if provider in {"", "manual"} else ""
    value, result = ingest_titles(provider, media_type, value, metadata, raw)
    _retire_display_subtitle(result, subtitle)
    if current != value:
        legacy = result.get("legacy", {})
        if not isinstance(legacy, dict):
            raise ValueError("Invalid legacy metadata")
        if "original_title" in legacy and legacy["original_title"] != current:
            raise ValueError("Conflicting legacy original title")
        result["legacy"] = {**legacy, "original_title": current}
    return value, result, "preserved" if current and current != value else "converted"
