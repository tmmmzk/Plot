from django.core.management.base import BaseCommand

from apps.media.summary_sync import sync_media_summaries


class Command(BaseCommand):
    help = "Recompute media summary columns and facets from stored provider metadata."

    def handle(self, *args, **options):
        updated = sync_media_summaries()
        self.stdout.write(self.style.SUCCESS(f"Updated {updated} media summaries"))
