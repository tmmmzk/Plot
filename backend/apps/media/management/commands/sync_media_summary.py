from django.core.management.base import BaseCommand
from django.db import transaction

from apps.media.media_summary import SUMMARY_FIELDS, derived_values
from apps.media.models import MediaFacet, MediaItem

BATCH_SIZE = 200


class Command(BaseCommand):
    help = "Recompute media summary columns and facets from stored provider metadata."

    def handle(self, *args, **options):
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
                    break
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
                MediaFacet.replace(facets_by_media)
                updated += len(changed)
                last_id = batch[-1].pk
        self.stdout.write(self.style.SUCCESS(f"Updated {updated} media summaries"))
