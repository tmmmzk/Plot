"""Reject old open browser tabs before reading or writing changed catalog contracts."""

from ninja.security import SessionAuth

CATALOG_CONTRACT = "credits-1,titles-1,publication-1,tracking-1,contributors-1,screen-1,game-1,relations-1"


def validate_contract_versions(metadata: dict) -> None:
    versions = metadata.get("contract_versions", {})
    supported = {"credits": 1, "titles": 1, "publication": 1, "contributors": 1, "screen": 1, "game": 1}
    if not isinstance(versions, dict) or any(
        key not in supported or type(value) is not int or value != supported[key]
        for key, value in versions.items()
    ):
        raise ValueError("Unsupported catalog domain version")


class CatalogContractMismatch(Exception):
    pass


class CatalogContractAuth(SessionAuth):
    # Runs as auth so an old tab gets the refresh notice after login checks but before request validation.
    def authenticate(self, request, key):
        user = super().authenticate(request, key)
        if user is not None and request.headers.get("X-Plot-Catalog-Contract") != CATALOG_CONTRACT:
            raise CatalogContractMismatch
        return user


catalog_auth = CatalogContractAuth()
