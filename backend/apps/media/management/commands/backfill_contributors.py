"""Migrate stored people and company roles in bounded batches; no provider requests and no tracking events."""

from collections import Counter

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from pydantic import ValidationError

from apps.media.contributors import migrate_contributors
from apps.media.media_summary import SUMMARY_FIELDS
from apps.media.models import MediaItem


class Command(BaseCommand):
    help = "Convert legacy creator/studio names to contributors with roles. Defaults to dry-run."

    def add_arguments(self, parser):
        mode = parser.add_mutually_exclusive_group()
        mode.add_argument("--apply", action="store_true")
        mode.add_argument("--dry-run", action="store_true")
        parser.add_argument("--batch", type=int, default=200)

    def handle(self, *args, **options):
        batch = options["batch"]
        if not 1 <= batch <= 5000:
            raise CommandError("--batch must be between 1 and 5000")
        counts = Counter(converted=0, preserved=0, current=0, conflict=0, error=0)
        for probe in MediaItem.objects.order_by("pk").only("id", "updated_at").iterator(chunk_size=batch):
            try:
                with transaction.atomic():
                    media = MediaItem.objects.select_for_update().get(pk=probe.pk)
                    if media.updated_at != probe.updated_at:
                        counts["conflict"] += 1
                        continue
                    metadata, status = migrate_contributors(media.primary_provider, media.media_type, media.metadata or {})
                    counts[status] += 1
                    if status != "current":
                        snapshot = metadata["legacy"]["contributors"]
                        snapshot["summary"] = {key: getattr(media, key).isoformat() if hasattr(getattr(media, key), "isoformat") else getattr(media, key) for key in SUMMARY_FIELDS}
                        snapshot["facets"] = [list(pair) for pair in media.facets.values_list("kind", "key")]
                    if options["apply"] and status != "current":
                        # save() recomputes summary columns and facets from the converted metadata.
                        media.metadata = metadata
                        media.save(update_fields=["metadata"])
            except (ValueError, ValidationError):
                counts["error"] += 1
                self.stderr.write(f"media_id={probe.pk}: invalid contributors or unsupported domain version")
        self.stdout.write(("apply" if options["apply"] else "dry-run") + " " + " ".join(f"{key}={value}" for key, value in counts.items()))
        if counts["error"] or counts["conflict"]:
            raise CommandError("Contributors backfill has unresolved errors or concurrent changes")
