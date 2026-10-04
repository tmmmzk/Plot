"""Shared runner for domain backfill commands: no provider requests and no tracking events."""

from collections import Counter

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from pydantic import ValidationError

from apps.media.models import MediaItem


class DomainBackfillCommand(BaseCommand):
    """Converts each media with `migrate(provider, media_type, metadata) -> (metadata, status)`. Defaults to dry-run."""

    label = ""

    def migrate(self, provider: str, media_type: str, metadata: dict) -> tuple[dict, str]:
        raise NotImplementedError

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
                if not options["apply"]:
                    # A dry-run writes nothing, so it reads without locking rows a refresh may need.
                    media = MediaItem.objects.only("primary_provider", "media_type", "metadata").get(pk=probe.pk)
                    counts[self.migrate(media.primary_provider, media.media_type, media.metadata or {})[1]] += 1
                    continue
                with transaction.atomic():
                    media = MediaItem.objects.select_for_update().get(pk=probe.pk)
                    if media.updated_at != probe.updated_at:
                        counts["conflict"] += 1
                        continue
                    metadata, status = self.migrate(media.primary_provider, media.media_type, media.metadata or {})
                    counts[status] += 1
                    if status != "current":
                        # save() recomputes summary columns and facets from the converted metadata.
                        media.metadata = metadata
                        media.save(update_fields=["metadata"])
            except (ValueError, ValidationError):
                counts["error"] += 1
                self.stderr.write(f"media_id={probe.pk}: invalid {self.label} or unsupported domain version")
        self.stdout.write(("apply" if options["apply"] else "dry-run") + " " + " ".join(f"{key}={value}" for key, value in counts.items()))
        if counts["error"] or counts["conflict"]:
            raise CommandError(f"{self.label.capitalize()} backfill has unresolved errors or concurrent changes")
