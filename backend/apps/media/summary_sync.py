"""Recompute stored media summaries, e.g. after the derivation code changed."""

from django.db import transaction

from .media_summary import SUMMARY_FIELDS, derived_values
from .models import MediaFacet, MediaItem

BATCH_SIZE = 200


def sync_media_summaries() -> int:
    """Recompute every media's summary columns and facets. Returns how many media changed."""
    updated = 0
    last_id = 0
    while True:
        with transaction.atomic():
            # Lock before reading metadata, in the same media-then-facets order as save().
            batch = list(
                MediaItem.objects.select_for_update()
                .filter(pk__gt=last_id)
                .order_by("pk")
                .only("id", "primary_provider", "media_type", "metadata", *SUMMARY_FIELDS)[:BATCH_SIZE]
            )
            if not batch:
                return updated
            changed = []
            facets_by_media = {}
            for media in batch:
                values, facets = derived_values(media.primary_provider, media.media_type, media.metadata)
                facets_by_media[media.pk] = facets
                if any(getattr(media, field) != values[field] for field in SUMMARY_FIELDS):
                    for field in SUMMARY_FIELDS:
                        setattr(media, field, values[field])
                    changed.append(media)
            if changed:
                MediaItem.objects.bulk_update(changed, SUMMARY_FIELDS)
            updated += len({media.pk for media in changed} | MediaFacet.replace(facets_by_media))
            last_id = batch[-1].pk
