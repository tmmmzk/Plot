"""Persist publication patches. Legacy evidence is read only by migration and backup conversion."""

import copy

from apps.media.contract import validate_contract_versions
from apps.providers.publication import (
    MISSING, PUBLICATION_FIELDS, PUBLICATION_PROVIDERS, PUBLICATION_TYPES, provider_code, publication_date,
    publication_patch, publication_year_patch, quantity, release_status, strings,
)
from apps.providers.publication_types import Publication
from apps.providers.classification import isbn_identifiers
from apps.providers.identity import supports_details
from apps.providers.normalization import language_code

PUBLICATION_VERSION = 2
# Version 2 added the serialization status and work format, which only AniList supplies.
V2_FIELDS = ("status", "work_format")


def stored_publication(metadata: dict) -> dict | None:
    catalog = metadata.get("catalog")
    value = catalog.get("publication") if isinstance(catalog, dict) else None
    return Publication.model_validate(value).model_dump() if value is not None else None


def _owned_fields(provider: str) -> tuple[str, ...]:
    booksellers = {"open-library", "yes24", "kakao-books", "national-library-korea", "naver-books"}
    fields = PUBLICATION_FIELDS
    if provider in booksellers:
        fields += ("media_format", "media_status")
    if provider == "open-library":
        fields += ("genres",)
    return fields


def publication_owned_fields(provider: str, media_type: str) -> tuple[str, ...]:
    """Old normalized fields the publication contract represents for this work."""
    if media_type not in PUBLICATION_TYPES:
        return ()
    # Version 2 added AniList's serialization status and work format.
    return _owned_fields(provider) + (("media_format", "media_status") if provider == "anilist" else ())


def set_publication(metadata: dict, value: dict | None, *, pending: bool = False) -> dict:
    validate_contract_versions(metadata)
    result = copy.deepcopy(metadata)
    if "catalog" in result and not isinstance(result["catalog"], dict):
        raise ValueError("Invalid catalog metadata")
    publication = Publication.model_validate(value).model_dump() if value is not None else None
    result["catalog"] = {**result.get("catalog", {}), "publication": publication}
    result["contract_versions"] = {**result.get("contract_versions", {}), "publication": PUBLICATION_VERSION}
    if pending:
        result["publication_pending"] = True
    else:
        result.pop("publication_pending", None)
    return result


def should_keep_selected_edition(provider: str, selected_id: str | None, incoming_id: str | None) -> bool:
    """A Work response cannot replace a selected Open Library edition, even with no edition."""
    return provider == "open-library" and bool(selected_id) and incoming_id != selected_id


def ingest_publication(
    metadata: dict,
    provider: str,
    media_type: str,
    detail: dict,
    provider_id: str = "",
    *,
    release_year: int | None,
) -> tuple[int | None, dict]:
    """Apply publication facts and their year projection from the same accepted patch.

    A migrated year can outlive its original date evidence. Keep it when a response
    omits the date, but let an explicit date replacement or clear supersede it.
    """
    if metadata.get("contract_versions", {}).get("publication") == 1:
        metadata, _ = _upgrade_v1(provider, media_type, provider_id, metadata)
    current = stored_publication(metadata)
    previous_edition = (current or {}).get("edition") or {}
    patch = publication_patch(
        provider, media_type, detail, provider_id,
        previous_isbns=previous_edition.get("isbns", []),
    )
    if patch is None:
        return release_year, set_publication(metadata, None)
    edition_patch = patch.get("edition")
    incoming_id = edition_patch.get("id") if isinstance(edition_patch, dict) else None
    if should_keep_selected_edition(provider, previous_edition.get("id"), incoming_id):
        patch.pop("edition", None)
    elif provider == "national-library-korea" and isinstance(edition_patch, dict) and "REAL_PUBLISH_DATE" not in detail:
        previous_date = previous_edition.get("published_at") or {}
        next_date = edition_patch.get("published_at") or {}
        if previous_date.get("basis") == "reported" and next_date.get("basis") == "scheduled":
            edition_patch.pop("published_at", None)
    # Only accepted fields participate in either the merge or the year projection.
    edition_patch = patch.get("edition", MISSING)
    value = {**(current or {}), **patch} if patch else current
    if isinstance(edition_patch, dict):
        value["edition"] = {**previous_edition, **edition_patch}
    year = publication_year_patch(value, patch)
    return release_year if year is MISSING else year, set_publication(metadata, value, pending=_waits_for_details(provider, provider_id, value))


def _waits_for_details(provider: str, provider_id: str, value: dict | None) -> bool:
    # A work whose ID the detail lookup cannot take will never get the facts, so it is not waiting.
    return value is None and provider in PUBLICATION_PROVIDERS and supports_details(provider, provider_id)


def migrate_publication_structure(payload: dict) -> dict:
    """Upgrade cached edition dates from their saved text, without a provider request."""
    if not isinstance(payload, dict) or payload.get("kind") != "editions" or not isinstance(payload.get("items"), list):
        return payload
    result = copy.deepcopy(payload)
    for item in result.get("items", []):
        # 0046 moved the date to released_at; such an edition is already current.
        if isinstance(item, dict) and "publication_date" not in item and "released_at" not in item:
            parsed = publication_date(item.get("release_date"))
            item["publication_date"] = None if parsed is MISSING else parsed
    return result


def _legacy_value(provider: str, normalized: dict, value: dict | None) -> dict | None:
    """Fallback only when scope is known; an OL search's all-edition facts stay in legacy."""
    value = copy.deepcopy(value or {})
    edition = value.get("edition") or {}
    # Empty legacy defaults are not evidence; explicit source clears in value still win.
    for field, old, unit in (("chapters", "chapter_count", "chapter"), ("volumes", "volume_count", "volume")):
        if field not in value and old in normalized:
            parsed = quantity(normalized[old], unit, "legacy")
            if parsed is not MISSING and parsed is not None:
                value[field] = parsed
    if provider == "anilist":
        for field, old in (("first_published_at", "release_date"), ("last_published_at", "end_date")):
            if field not in value and old in normalized:
                parsed = publication_date(normalized[old], basis="legacy")
                if parsed is not MISSING and parsed is not None:
                    value[field] = parsed
    elif provider != "open-library":
        for field, old in (
            ("format", "publication_format"),
            ("statement", "edition_statement"),
            ("volume_label", "volume_label"),
            ("series_title", "series_title"),
            ("availability", "availability_status"),
        ):
            if provider == "yes24" and field == "statement":
                # The old field copied itemFormat (often dimensions), not an edition statement.
                continue
            if field not in edition and isinstance(normalized.get(old), str) and normalized[old]:
                edition[field] = normalized[old]
        if "published_at" not in edition and "release_date" in normalized:
            parsed = publication_date(normalized["release_date"], basis="legacy")
            if parsed is not MISSING and parsed is not None:
                edition["published_at"] = parsed
        if "pages" not in edition and "page_count" in normalized:
            parsed = quantity(normalized["page_count"], "page", "legacy")
            if parsed is not MISSING and parsed is not None:
                edition["pages"] = parsed
        if "languages" not in edition and normalized.get("language"):
            code = language_code(normalized["language"])
            edition["languages"] = [code] if code else []
        if "isbns" not in edition and normalized.get("isbn"):
            edition["isbns"] = isbn_identifiers(normalized["isbn"])
        if "publishers" not in edition and normalized.get("publishers"):
            parsed = strings(normalized["publishers"])
            if parsed is not MISSING:
                edition["publishers"] = parsed
        if edition:
            value["edition"] = edition
    return Publication.model_validate(value).model_dump() if value else None


def migrate_publication(provider: str, media_type: str, provider_id: str, release_year: int | None, metadata: dict) -> tuple[int | None, dict, str]:
    validate_contract_versions(metadata)
    if "publication_pending" in metadata and type(metadata["publication_pending"]) is not bool:
        raise ValueError("Invalid publication enrichment state")
    version = metadata.get("contract_versions", {}).get("publication")
    if version == PUBLICATION_VERSION:
        stored_publication(metadata)
        return release_year, metadata, "current"
    if version == 1:
        result, used_legacy = _upgrade_v1(provider, media_type, provider_id, metadata)
        return release_year, result, "preserved" if used_legacy else "converted"
    if media_type not in PUBLICATION_TYPES:
        return release_year, set_publication(metadata, None), "converted"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    patch = publication_patch(provider, media_type, raw, provider_id)
    value = _legacy_value(provider, normalized, patch)
    legacy_fields = None
    if isinstance(metadata.get("normalized"), dict):
        legacy_fields = {key: normalized[key] for key in _owned_fields(provider) if key in normalized}
    snapshot = {"release_year": release_year, "normalized": legacy_fields}
    legacy = metadata.get("legacy", {})
    if not isinstance(legacy, dict) or ("publication" in legacy and legacy["publication"] != snapshot):
        raise ValueError("Conflicting legacy publication metadata")
    result = set_publication(metadata, value, pending=_waits_for_details(provider, provider_id, value))
    result["legacy"] = {**legacy, "publication": snapshot}
    if isinstance(result.get("normalized"), dict):
        for key in _owned_fields(provider):
            result["normalized"].pop(key, None)
    year = publication_year_patch(value, patch)
    return release_year if year is MISSING else year, result, "preserved" if snapshot["normalized"] else "converted"


def _upgrade_v1(provider: str, media_type: str, provider_id: str, metadata: dict) -> tuple[dict, bool]:
    """Add the version 2 fields from the stored raw, else from the old normalized status and format.
    Also says whether an old normalized value was used."""
    value = stored_publication(metadata)
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    patch = publication_patch(provider, media_type, raw, provider_id) or {}
    extra = {key: patch[key] for key in V2_FIELDS if key in patch}
    used_legacy = False
    if provider == "anilist" and media_type in PUBLICATION_TYPES:
        legacy = {"status": release_status(normalized.get("media_status")), "work_format": provider_code(normalized.get("media_format"))}
        legacy = {key: item for key, item in legacy.items() if item not in (None, MISSING) and key not in extra}
        used_legacy = bool(legacy)
        extra = {**legacy, **extra}
    if extra:
        value = {**(value or {}), **extra}
    result = set_publication(metadata, value, pending=bool(metadata.get("publication_pending")))
    if extra and isinstance(result.get("normalized"), dict):
        for key in ("media_status", "media_format"):
            result["normalized"].pop(key, None)
    return result, used_legacy


def downgrade_publication(metadata: dict) -> dict:
    """Undo 0044: the version 2 fields go back to the old normalized status and format."""
    if metadata.get("contract_versions", {}).get("publication") != PUBLICATION_VERSION:
        return metadata
    result = copy.deepcopy(metadata)
    value = (result.get("catalog") or {}).get("publication")
    if isinstance(value, dict):
        status, work_format = value.pop("status", None), value.pop("work_format", None)
        restored = {key: item for key, item in (("media_status", (status or {}).get("source_text")), ("media_format", work_format)) if item}
        if restored:
            result["normalized"] = {**(result.get("normalized") or {}), **restored}
        if not any(value.values()):
            # The upgrade made it only to hold those two fields.
            result["catalog"]["publication"] = None
    result["contract_versions"]["publication"] = 1
    return result


def restore_publication(metadata: dict, release_year: int | None) -> tuple[int | None, dict]:
    result = copy.deepcopy(metadata)
    legacy = result.get("legacy", {})
    snapshot = legacy.pop("publication", None) if isinstance(legacy, dict) else None
    if snapshot is not None:
        release_year = snapshot["release_year"]
        if snapshot["normalized"] is not None:
            result["normalized"] = {**result.get("normalized", {}), **snapshot["normalized"]}
    result.get("catalog", {}).pop("publication", None)
    result.get("contract_versions", {}).pop("publication", None)
    result.pop("publication_pending", None)
    for key in ("legacy", "catalog", "contract_versions"):
        if result.get(key) == {}:
            result.pop(key)
    return release_year, result
