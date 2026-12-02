"""Reject old open browser tabs before reading or writing changed catalog contracts."""

from ninja.security import SessionAuth

from apps.core.api_errors import ApiError

CATALOG_CONTRACT = "credits-4,titles-2,publication-3,tracking-3,contributors-1,screen-3,game-3,relations-1,overview-3,items-2,structure-4,classification-1,summary-1,watches-1,library-8,preview-1,activity-1,people-1,ratings-5,releases-2,discover-1,stats-1,notifications-1,lists-2"


# Every stored version this release reads; an older one is upgraded when the domain is next written.
SUPPORTED_VERSIONS = {
    "credits": {1}, "titles": {1, 2}, "publication": {1, 2}, "contributors": {1},
    "screen": {1, 2}, "game": {1, 2, 3}, "overview": {1},
}


def validate_contract_versions(metadata: dict) -> None:
    versions = metadata.get("contract_versions", {})
    if not isinstance(versions, dict) or any(
        key not in SUPPORTED_VERSIONS or type(value) is not int or value not in SUPPORTED_VERSIONS[key]
        for key, value in versions.items()
    ):
        raise ValueError("Unsupported catalog domain version")


class CatalogContractAuth(SessionAuth):
    # Runs as auth so an old tab gets the refresh notice after login checks but before request validation.
    def authenticate(self, request, key):
        user = super().authenticate(request, key)
        if user is not None and request.headers.get("X-Plot-Catalog-Contract") != CATALOG_CONTRACT:
            raise ApiError(409, "contract_mismatch")
        return user


catalog_auth = CatalogContractAuth()
