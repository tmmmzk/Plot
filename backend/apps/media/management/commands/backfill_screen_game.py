"""Migrate stored screen and game facts in bounded batches."""

from apps.media.details import migrate_details
from apps.media.management.backfill import DomainBackfillCommand


class Command(DomainBackfillCommand):
    help = "Convert legacy overview, screen and game fields to their facts. Defaults to dry-run."
    label = "overview, screen and game facts"

    def migrate(self, provider, media_type, metadata):
        return migrate_details(provider, media_type, metadata)
