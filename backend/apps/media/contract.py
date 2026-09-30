"""Reject old open browser tabs before reading or writing the changed credits contract."""

from ninja.security import SessionAuth

CATALOG_CONTRACT = "credits-1"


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
