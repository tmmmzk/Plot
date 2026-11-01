"""A work's category, the one every screen and filter files it under. `media_type` only names the provider's kind of
record: it decides how the provider is called and whether seasons apply, never where a work belongs."""

from django.db.models import Value
from django.db.models.functions import Coalesce, NullIf


def effective_category(media, override: str = "") -> str:
    """The user's choice on their records, or how the work was filed."""
    return override or media.library_category or media.media_type


def effective_category_expression():
    """`effective_category` for a query over tracking entries."""
    return Coalesce(NullIf("library_category", Value("")), NullIf("media__library_category", Value("")), "media__media_type")
