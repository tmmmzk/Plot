from django.core.management.base import BaseCommand

from apps.media.media_summary import SUMMARY_FIELDS, derived_values
from apps.media.models import MediaFacet, MediaItem

BATCH_SIZE = 200


class Command(BaseCommand):
    help = "Recompute media summary columns and facets from stored provider metadata."

    def handle(self, *args, **options):
        updated = 0
        batch = []
        rows = MediaItem.objects.only("id", "primary_provider", "media_type", "metadata", *SUMMARY_FIELDS)
        for media in rows.iterator(chunk_size=BATCH_SIZE):
            batch.append((media, *derived_values(media.primary_provider, media.media_type, media.metadata)))
            if len(batch) >= BATCH_SIZE:
                updated += self.flush(batch)
                batch = []
        if batch:
            updated += self.flush(batch)
        self.stdout.write(self.style.SUCCESS(f"Updated {updated} media summaries"))

    @staticmethod
    def flush(batch) -> int:
        MediaFacet.replace({media.id: facets for media, _, facets in batch})
        changed = []
        for media, values, _ in batch:
            if any(getattr(media, field) != values[field] for field in SUMMARY_FIELDS):
                for field in SUMMARY_FIELDS:
                    setattr(media, field, values[field])
                changed.append(media)
        if changed:
            MediaItem.objects.bulk_update(changed, SUMMARY_FIELDS)
        return len(changed)
