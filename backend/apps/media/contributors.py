"""Store, migrate and restore people and company roles without touching user tracking data."""

import copy

from apps.media.contract import validate_contract_versions
from apps.providers.contributors import (
    COMPANY_SOURCES, CONTRIBUTORS_VERSION, PEOPLE_SOURCES, ContributorsParseError, national_library_people, yes24_people,
    contributors_patch, merge_contributors, public_contributors,
)
from apps.providers.credit_types import StoredContributors
from apps.providers.publication import PUBLICATION_TYPES

# Old normalized fields that only described contributors. Book publishers belong to publication.
OWNED_FIELDS = ("creators", "studios")
EMPTY = {"people": None, "companies": None}


def _owned_fields(media_type: str) -> tuple[str, ...]:
    return OWNED_FIELDS if media_type in PUBLICATION_TYPES else (*OWNED_FIELDS, "publishers")


def stored_contributors(metadata: dict) -> dict | None:
    catalog = metadata.get("catalog")
    value = catalog.get("contributors") if isinstance(catalog, dict) else None
    return StoredContributors.model_validate(value).model_dump() if value is not None else None


def set_contributors(metadata: dict, value: dict | None) -> dict:
    validate_contract_versions(metadata)
    result = copy.deepcopy(metadata)
    catalog = result.get("catalog", {})
    versions = result.get("contract_versions", {})
    if not isinstance(catalog, dict) or not isinstance(versions, dict):
        raise ValueError("Invalid catalog metadata")
    stored = StoredContributors.model_validate(value or EMPTY).model_dump()
    result["catalog"] = {**catalog, "contributors": stored}
    result["contract_versions"] = {**versions, "contributors": CONTRIBUTORS_VERSION}
    return result


def contributors_collected(metadata: dict) -> bool:
    """False until a server response has supplied contributors, so an add fetches server details.

    A detail refresh counts even when it carried no contributor field; refetching on every add would
    not change that answer.
    """
    if metadata.get("contract_versions", {}).get("contributors") != CONTRIBUTORS_VERSION:
        return False
    stored = stored_contributors(metadata) or EMPTY
    received = any(collection and set(collection["sources"]) - {"legacy"} for collection in stored.values())
    return received or bool(metadata.get("detail_refreshed_at"))


def ingest_contributors(metadata: dict, provider: str, media_type: str, detail: dict) -> dict:
    """Merge the provider fields this response carries; other fields and failed fields stay."""
    if metadata.get("contract_versions", {}).get("contributors") != CONTRIBUTORS_VERSION:
        # Media saved before this contract keeps what its stored raw already proved.
        metadata, _ = migrate_contributors(provider, media_type, metadata)
    patch = contributors_patch(provider, media_type, detail)
    current = stored_contributors(metadata)
    if not patch["people"] and not patch["companies"]:
        return metadata
    return set_contributors(metadata, merge_contributors(provider, media_type, current, patch))


def contributors_payload(provider: str, media_type: str, metadata: dict) -> dict:
    return public_contributors(provider, media_type, stored_contributors(metadata))


def _legacy_value(provider: str, media_type: str, normalized: dict) -> dict:
    """Move old name lists only where their role is certain from the provider and media type."""
    def names(key):
        values = normalized.get(key)
        return [value.strip() for value in values if isinstance(value, str) and value.strip()] if isinstance(values, list) else []

    person_role = {("tmdb", "movie"): ["director"], ("tmdb", "tv"): ["creator"]}.get((provider, media_type), [])
    company_role = {"anilist": "animation_studio", "tmdb": "production", "igdb": "developer"}.get(provider)
    people = []
    if (provider, media_type) in PEOPLE_SOURCES and names("creators"):
        # Old YES24 and NL lists could still hold role words; their parsers recover the roles. The old
        # normalizer split author lines on commas, so joining with one restores "글,그림".
        try:
            parsed = yes24_people(",".join(names("creators"))) if provider == "yes24" else national_library_people(names("creators")) if provider == "national-library-korea" else None
        except ContributorsParseError:
            parsed = None
        people = [{**item, "source": "legacy"} for item in parsed] if parsed is not None else [
            {"person": {"ref": None, "name": name, "native_name": None, "image_url": None, "external_url": None},
             "roles": person_role, "source_roles": [], "source": "legacy"}
            for name in dict.fromkeys(names("creators"))
        ]
    companies = []
    if (provider, media_type) in COMPANY_SOURCES and company_role:
        companies = [{"name": name, "provider_id": None, "roles": [company_role], "main": None, "source": "legacy"} for name in dict.fromkeys(names("studios"))]
        if provider == "igdb":
            for name in dict.fromkeys(names("publishers")):
                match = next((item for item in companies if item["name"] == name), None)
                if match:
                    match["roles"].append("publisher")
                else:
                    companies.append({"name": name, "provider_id": None, "roles": ["publisher"], "main": None, "source": "legacy"})
    # The old normalizer wrote [] by default, so an empty list does not prove there were none.
    return StoredContributors.model_validate({
        "people": {"items": people, "sources": {"legacy": "unknown"}} if people else None,
        "companies": {"items": companies, "sources": {"legacy": "unknown"}} if companies else None,
    }).model_dump()


def migrate_contributors(provider: str, media_type: str, metadata: dict) -> tuple[dict, str]:
    """The only reader of legacy normalized creators/studios; used by backfill and versioned backups."""
    validate_contract_versions(metadata)
    if metadata.get("contract_versions", {}).get("contributors") == CONTRIBUTORS_VERSION:
        stored_contributors(metadata)
        return metadata, "current"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    from_raw = merge_contributors(provider, media_type, None, contributors_patch(provider, media_type, raw))
    legacy = _legacy_value(provider, media_type, normalized)
    # Raw fields win; a kind the raw cannot supply falls back to the old names.
    value = {kind: from_raw[kind] if from_raw[kind] and from_raw[kind]["sources"] else legacy[kind] for kind in ("people", "companies")}
    owned = {key: normalized[key] for key in _owned_fields(media_type) if key in normalized} if isinstance(metadata.get("normalized"), dict) else None
    snapshot = {"normalized": owned}
    previous = metadata.get("legacy", {})
    if not isinstance(previous, dict) or ("contributors" in previous and previous["contributors"] != snapshot):
        raise ValueError("Conflicting legacy contributors metadata")
    result = set_contributors(metadata, value)
    result["legacy"] = {**previous, "contributors": snapshot}
    if isinstance(result.get("normalized"), dict):
        for key in _owned_fields(media_type):
            result["normalized"].pop(key, None)
    used_legacy = any(collection and "legacy" in collection["sources"] for collection in value.values())
    return result, "preserved" if used_legacy else "converted"


def restore_contributors(metadata: dict) -> dict:
    result = copy.deepcopy(metadata)
    legacy = result.get("legacy", {})
    snapshot = legacy.pop("contributors", None) if isinstance(legacy, dict) else None
    if snapshot is not None and snapshot.get("normalized") is not None:
        result["normalized"] = {**result.get("normalized", {}), **snapshot["normalized"]}
    result.get("catalog", {}).pop("contributors", None)
    result.get("contract_versions", {}).pop("contributors", None)
    for key in ("legacy", "catalog", "contract_versions"):
        if result.get(key) == {}:
            result.pop(key)
    return result
