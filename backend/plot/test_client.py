from django.test import Client

from apps.media.contract import CATALOG_CONTRACT


class CatalogClient(Client):
    """Existing API tests represent the current frontend; mismatch tests use Django's bare Client."""

    def __init__(self, *args, **kwargs):
        kwargs.setdefault("HTTP_X_PLOT_CATALOG_CONTRACT", CATALOG_CONTRACT)
        super().__init__(*args, **kwargs)
