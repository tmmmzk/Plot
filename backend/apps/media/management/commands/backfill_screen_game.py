"""Migrate stored screen and game facts in bounded batches."""

from apps.media.details import migrate_details
from apps.media.management.backfill import DomainBackfillCommand


class Command(DomainBackfillCommand):
    help = "Convert legacy runtime, language and game fields to screen and game facts. Defaults to dry-run."
    label = "screen and game facts"

    def migrate(self, provider, media_type, metadata):
        return migrate_details(provider, media_type, metadata)
