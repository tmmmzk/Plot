from dataclasses import fields

from django.test import Client

from apps.media.contract import CATALOG_CONTRACT


class CatalogClient(Client):
    """Existing API tests represent the current frontend; mismatch tests use Django's bare Client."""

    def __init__(self, *args, **kwargs):
        kwargs.setdefault("HTTP_X_PLOT_CATALOG_CONTRACT", CATALOG_CONTRACT)
        super().__init__(*args, **kwargs)


def _seed_fields() -> set[str]:
    """The flat fields a test writes for a work, as the addition code names them."""
    from apps.media.tracking_schemas import MediaSeed

    return {field.name for field in fields(MediaSeed)}


def seed_request(payload: dict) -> dict:
    """A work seed written with the provider's flat fields, as the screen sends it: the work's summary."""
    return {
        "source": {"provider": payload["provider_key"], "id": payload["provider_id"], "url": payload.get("external_url", "")},
        "media_type": payload["media_type"],
        "title": payload["title"],
        "release_year": payload.get("year"),
        "images": {"poster": {"url": payload.get("poster_url", "")}},
    }


def addition_request(payload: dict) -> dict:
    """An addition written as one flat dict: the work's summary goes under item, its first record beside it."""
    return {"item": seed_request(payload), **{key: value for key, value in payload.items() if key not in _seed_fields()}}


def media_seed(**payload):
    """The seed the addition code works with, read through the request schema as a request would be."""
    from apps.media.tracking_schemas import MediaSeedIn, seed_input

    request = seed_request(payload)
    # Fields the request schema has no place for, such as a forged raw response, never reach the seed.
    return seed_input(MediaSeedIn(**request, **{key: value for key, value in payload.items() if key not in _seed_fields()}))
