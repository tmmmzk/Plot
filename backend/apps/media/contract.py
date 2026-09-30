"""Reject old open browser tabs before reading or writing the changed credits contract."""

from functools import wraps

CATALOG_CONTRACT = "credits-1"


class CatalogContractMismatch(Exception):
    pass


def catalog_contract(view):
    @wraps(view)
    def checked(request, *args, **kwargs):
        if request.headers.get("X-Plot-Catalog-Contract") != CATALOG_CONTRACT:
            raise CatalogContractMismatch
        return view(request, *args, **kwargs)
    return checked
