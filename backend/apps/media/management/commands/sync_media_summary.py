from django.core.management.base import BaseCommand

from apps.media.media_summary import sync_summary_fields
from apps.media.models import MediaFacet, MediaItem


class Command(BaseCommand):
    help = "Recompute media summary columns and facets from stored provider metadata."

    def handle(self, *args, **options):
        updated = sync_summary_fields(MediaItem, MediaFacet)
        self.stdout.write(self.style.SUCCESS(f"Updated {updated} media summaries"))
