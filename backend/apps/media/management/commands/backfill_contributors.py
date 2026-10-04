"""Migrate stored people and company roles in bounded batches."""

from apps.media.contributors import migrate_contributors
from apps.media.management.backfill import DomainBackfillCommand


class Command(DomainBackfillCommand):
    help = "Convert legacy creator/studio names to contributors with roles. Defaults to dry-run."
    label = "contributors"

    def migrate(self, provider, media_type, metadata):
        return migrate_contributors(provider, media_type, metadata)
