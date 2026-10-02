"""Persist publication patches. Legacy evidence is read only by migration and backup conversion."""

import copy

from apps.media.contract import validate_contract_versions
from apps.providers.publication import (
    MISSING, PUBLICATION_FIELDS, PUBLICATION_PROVIDERS, PUBLICATION_TYPES, publication_date,
    publication_patch, publication_year, quantity, strings,
)
from apps.providers.publication_types import Publication
from apps.providers.classification import isbn_identifiers
from apps.providers.normalization import language_code

PUBLICATION_VERSION = 1


def stored_publication(metadata: dict) -> dict | None:
    catalog = metadata.get("catalog")
    value = catalog.get("publication") if isinstance(catalog, dict) else None
    return Publication.model_validate(value).model_dump() if value is not None else None


def _owned_fields(provider: str):
    booksellers = {"open-library", "yes24", "kakao-books", "national-library-korea", "naver-books"}
    return (*PUBLICATION_FIELDS, *(("media_format", "media_status") if provider in booksellers else ()), *(("genres",) if provider == "open-library" else ()))


def set_publication(metadata: dict, value: dict | None, *, pending: bool = False) -> dict:
    validate_contract_versions(metadata)
    result = copy.deepcopy(metadata)
    if "catalog" in result and not isinstance(result["catalog"], dict):
        raise ValueError("Invalid catalog metadata")
    result["catalog"] = {**result.get("catalog", {}), "publication": Publication.model_validate(value).model_dump() if value is not None else None}
    result["contract_versions"] = {**result.get("contract_versions", {}), "publication": PUBLICATION_VERSION}
    if pending:
        result["publication_pending"] = True
    else:
        result.pop("publication_pending", None)
    return result


def should_keep_selected_edition(provider: str, selected_id: str | None, incoming_id: str | None) -> bool:
    """A Work response cannot replace a selected Open Library edition, even with no edition."""
    return provider == "open-library" and bool(selected_id) and incoming_id != selected_id


def ingest_publication(metadata: dict, provider: str, media_type: str, detail: dict, provider_id: str = "") -> dict:
    current = stored_publication(metadata)
    previous_edition = (current or {}).get("edition") or {}
    patch = publication_patch(provider, media_type, detail, provider_id, previous_isbns=previous_edition.get("isbns", []))
    if patch is None:
        return set_publication(metadata, None)
    next_edition = patch.get("edition") or {}
    if should_keep_selected_edition(provider, previous_edition.get("id"), next_edition.get("id")):
        patch.pop("edition", None)
    if provider == "national-library-korea" and "REAL_PUBLISH_DATE" not in detail:
        previous_date = previous_edition.get("published_at") or {}
        next_date = next_edition.get("published_at") or {}
        if previous_date.get("basis") == "reported" and next_date.get("basis") == "scheduled":
            next_edition.pop("published_at", None)
    if not patch:
        return set_publication(metadata, current, pending=current is None and provider in PUBLICATION_PROVIDERS)
    value = {**(current or {}), **patch}
    if isinstance(patch.get("edition"), dict):
        value["edition"] = {**previous_edition, **patch["edition"]}
    return set_publication(metadata, value)


def migrate_publication_structure(payload: dict) -> dict:
    """Upgrade cached edition dates from their saved text, without a provider request."""
    if not isinstance(payload, dict) or payload.get("kind") != "editions" or not isinstance(payload.get("items"), list):
        return payload
    result = copy.deepcopy(payload)
    for item in result.get("items", []):
        if isinstance(item, dict) and "publication_date" not in item:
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
        for field, old in (("format", "publication_format"), ("statement", "edition_statement"), ("volume_label", "volume_label"), ("series_title", "series_title"), ("availability", "availability_status")):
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
    if metadata.get("contract_versions", {}).get("publication") == PUBLICATION_VERSION:
        stored_publication(metadata)
        return release_year, metadata, "current"
    if media_type not in PUBLICATION_TYPES:
        return release_year, set_publication(metadata, None), "converted"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    patch = publication_patch(provider, media_type, raw, provider_id)
    value = _legacy_value(provider, normalized, patch)
    snapshot = {"release_year": release_year, "normalized": {key: normalized[key] for key in _owned_fields(provider) if key in normalized} if isinstance(metadata.get("normalized"), dict) else None}
    legacy = metadata.get("legacy", {})
    if not isinstance(legacy, dict) or ("publication" in legacy and legacy["publication"] != snapshot):
        raise ValueError("Conflicting legacy publication metadata")
    result = set_publication(metadata, value, pending=value is None and provider in PUBLICATION_PROVIDERS)
    result["legacy"] = {**legacy, "publication": snapshot}
    if isinstance(result.get("normalized"), dict):
        for key in _owned_fields(provider):
            result["normalized"].pop(key, None)
    year = publication_year(value)
    return year if year is not None else release_year, result, "preserved" if snapshot["normalized"] else "converted"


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
