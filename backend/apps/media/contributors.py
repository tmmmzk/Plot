"""Store, migrate and restore people and company roles without touching user tracking data."""

import copy

from apps.media.contract import validate_contract_versions
from apps.providers.contributors import (
    COMPANY_SOURCES, CONTRIBUTORS_VERSION, PEOPLE_SOURCES, STUDIO_ROLES, ContributorsParseError, contributors_patch,
    is_creative, merge_contributors, national_library_people, public_contributors, yes24_people,
)
from apps.providers.credit_types import StoredContributors

EMPTY = {"people": None, "companies": None}


def _owned_fields(provider: str, media_type: str) -> tuple[str, ...]:
    """Old normalized name lists this contract now represents; others stay where they were."""
    fields = ()
    if (provider, media_type) in PEOPLE_SOURCES:
        fields += ("creators",)
    if (provider, media_type) in COMPANY_SOURCES:
        fields += ("studios", "publishers") if provider == "igdb" else ("studios",)
    return fields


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
    # Unknown coverage only comes from names moved out of old metadata.
    received = any(collection and set(collection["sources"].values()) - {"unknown"} for collection in stored.values())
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


def _person(name: str, roles: list[str], source: str) -> dict:
    return {"person": {"ref": None, "name": name, "native_name": None, "image_url": None, "external_url": None},
            "roles": roles, "source_roles": [], "source": source}


def _legacy_patch(provider: str, media_type: str, normalized: dict) -> dict:
    """Old name lists as the provider fields they were derived from, with unknown coverage.

    Linking each list to its field means a later response replaces it only when it carries that
    field: a networks update keeps the production companies moved here.
    """
    def names(key):
        values = normalized.get(key)
        return list(dict.fromkeys(value.strip() for value in values if isinstance(value, str) and value.strip())) if isinstance(values, list) else []

    patch: dict[str, dict] = {"people": {}, "companies": {}}
    creators = names("creators")
    if creators and (provider, media_type) in PEOPLE_SOURCES:
        source = PEOPLE_SOURCES[(provider, media_type)][0]
        people = None
        if provider in {"yes24", "national-library-korea"}:
            # Old YES24 and NL lists could still hold role words; their parsers recover the roles. The
            # old normalizer split author lines on commas, so joining with one restores "글,그림".
            try:
                people = yes24_people(",".join(creators)) if provider == "yes24" else national_library_people(creators)
            except ContributorsParseError:
                people = None
        if people is None:
            roles = {("tmdb", "movie"): ["director"], ("tmdb", "tv"): ["creator"]}.get((provider, media_type))
            roles = roles if roles is not None else [] if provider == "naver-books" else ["author"]
            people = [_person(name, roles, source) for name in creators]
        patch["people"][source] = ([{**item, "source": source} for item in people], "unknown")
    role = {"anilist": "animation_studio", "tmdb": "production", "igdb": "developer"}.get(provider)
    if role and (provider, media_type) in COMPANY_SOURCES:
        source = COMPANY_SOURCES[(provider, media_type)][0]
        companies = [{"name": name, "provider_id": None, "roles": [role], "main": True if provider == "anilist" else None, "source": source} for name in names("studios")]
        if provider == "igdb":
            for name in names("publishers"):
                match = next((item for item in companies if item["name"] == name), None)
                if match:
                    match["roles"].append("publisher")
                else:
                    companies.append({"name": name, "provider_id": None, "roles": ["publisher"], "main": None, "source": source})
        if companies:
            patch["companies"][source] = (companies, "unknown")
    # The old normalizer wrote [] by default, so an empty list does not prove there were none.
    return patch


def migrate_contributors(provider: str, media_type: str, metadata: dict) -> tuple[dict, str]:
    """The only reader of legacy normalized creators/studios; used by backfill and versioned backups."""
    validate_contract_versions(metadata)
    if metadata.get("contract_versions", {}).get("contributors") == CONTRIBUTORS_VERSION:
        stored_contributors(metadata)
        return metadata, "current"
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    # Raw fields win field by field; a field the raw cannot supply keeps the old names.
    legacy = merge_contributors(provider, media_type, None, _legacy_patch(provider, media_type, normalized))
    value = merge_contributors(provider, media_type, legacy, contributors_patch(provider, media_type, raw))
    result = set_contributors(metadata, value)
    if isinstance(result.get("normalized"), dict):
        for key in _owned_fields(provider, media_type):
            result["normalized"].pop(key, None)
    used_legacy = any(collection and "unknown" in collection["sources"].values() for collection in value.values())
    return result, "preserved" if used_legacy else "converted"


def previous_names(provider: str, media_type: str, metadata: dict) -> dict[str, list[str]]:
    """The old creators/studios/publishers lists for the current contributors.

    The previous release derived these from the same provider fields; only its TMDB film creators were
    directors alone.
    """
    stored = stored_contributors(metadata) or EMPTY
    people = (stored["people"] or {}).get("items", [])
    companies = (stored["companies"] or {}).get("items", [])
    if (provider, media_type) == ("tmdb", "movie"):
        people = [person for person in people if "director" in person["roles"]]
    names = {
        "creators": [person["person"]["name"] for person in people if is_creative(person)],
        "studios": [company["name"] for company in companies if STUDIO_ROLES.intersection(company["roles"])],
        "publishers": [company["name"] for company in companies if "publisher" in company["roles"]],
    }
    return {key: list(dict.fromkeys(names[key])) for key in _owned_fields(provider, media_type)}


def restore_contributors(provider: str, media_type: str, metadata: dict) -> dict:
    """Translate the current contributors back to the old name lists, so later refreshes survive a rollback."""
    result = copy.deepcopy(metadata)
    if result.get("contract_versions", {}).get("contributors") == CONTRIBUTORS_VERSION:
        result["normalized"] = {**result.get("normalized", {}), **previous_names(provider, media_type, result)}
    result.get("catalog", {}).pop("contributors", None)
    result.get("contract_versions", {}).pop("contributors", None)
    for key in ("catalog", "contract_versions"):
        if result.get(key) == {}:
            result.pop(key)
    return result
