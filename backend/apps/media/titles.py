"""Migrate title facts without treating display subtitles as provider facts.

Version 2 no longer keeps the display line a client sent when adding a work (`display_subtitle`):
responses show the original title, creators or platforms from their own fields."""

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


def migrate_titles(provider: str, media_type: str, current: str, metadata: dict) -> tuple[str, dict]:
    """Read legacy title evidence only during migration and backup conversion; never fetch a provider."""
    validate_contract_versions(metadata)
    if not isinstance(current, str) or len(current) > 255:
        raise ValueError("Invalid original title")
    if "original_title_pending" in metadata and type(metadata["original_title_pending"]) is not bool:
        raise ValueError("Invalid original title enrichment state")
    version = metadata.get("contract_versions", {}).get("titles")
    if version == TITLES_VERSION:
        return current, metadata
    if version == 1:
        result = copy.deepcopy(metadata)
        # Version 2 dropped the display line; the original title stays the title fact.
        result.pop("display_subtitle", None)
        result["contract_versions"] = {**result["contract_versions"], "titles": TITLES_VERSION}
        return current, result
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    # Manually supplied titles are already title facts, not an old provider's display subtitle.
    value = current if provider in {"", "manual"} else ""
    value, result = ingest_titles(provider, media_type, value, metadata, raw)
    result.pop("display_subtitle", None)
    return value, result
