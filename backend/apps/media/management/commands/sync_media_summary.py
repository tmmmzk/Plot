from django.core.management.base import BaseCommand
from django.db import transaction

from apps.media.media_summary import MEDIA_SUMMARY_VERSION, SUMMARY_FIELDS, derived_values
from apps.media.models import MediaFacet, MediaItem, MediaSummaryState

BATCH_SIZE = 200


class Command(BaseCommand):
    help = "Recompute media summary columns and facets from stored provider metadata."

    def add_arguments(self, parser):
        parser.add_argument(
            "--if-outdated",
            action="store_true",
            help="Only run when the stored summaries were computed with an older MEDIA_SUMMARY_VERSION.",
        )

    def handle(self, *args, if_outdated=False, **options):
        state, _ = MediaSummaryState.objects.get_or_create(pk=1)
        if if_outdated and state.version == MEDIA_SUMMARY_VERSION:
            self.stdout.write(f"Media summaries are up to date (version {MEDIA_SUMMARY_VERSION})")
            return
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
                updated += len({media.pk for media in changed} | MediaFacet.replace(facets_by_media))
                last_id = batch[-1].pk
        MediaSummaryState.objects.filter(pk=1).update(version=MEDIA_SUMMARY_VERSION)
        self.stdout.write(self.style.SUCCESS(f"Updated {updated} media summaries (version {MEDIA_SUMMARY_VERSION})"))
