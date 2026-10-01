"""Inspect or migrate title facts without provider calls or tracking changes."""

from collections import Counter

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.media.models import MediaItem
from apps.media.titles import migrate_titles


class Command(BaseCommand):
    help = "Separate original titles from display subtitles. Defaults to dry-run."

    def add_arguments(self, parser):
        mode = parser.add_mutually_exclusive_group()
        mode.add_argument("--apply", action="store_true")
        mode.add_argument("--dry-run", action="store_true")
        parser.add_argument("--batch", type=int, default=200)

    def handle(self, *args, **options):
        batch = options["batch"]
        if not 1 <= batch <= 5000:
            raise CommandError("--batch must be between 1 and 5000")
        counts = Counter(converted=0, preserved=0, current=0, conflict=0, error=0, unverified=0, pending=0)
        for probe in MediaItem.objects.order_by("pk").only("id", "updated_at").iterator(chunk_size=batch):
            try:
                with transaction.atomic():
                    media = MediaItem.objects.select_for_update().get(pk=probe.pk)
                    if media.updated_at != probe.updated_at:
                        counts["conflict"] += 1
                        continue
                    original, metadata, status = migrate_titles(media.primary_provider, media.media_type, media.original_title, media.metadata or {})
                    counts[status] += 1
                    counts["unverified"] += bool(media.original_title and not original and status != "current")
                    counts["pending"] += bool(metadata.get("original_title_pending"))
                    if options["apply"] and (media.metadata != metadata or media.original_title != original):
                        media.original_title = original
                        media.metadata = metadata
                        # A storage migration does not edit the user's work or create a new revision.
                        media.save(update_fields=["original_title", "metadata"])
            except ValueError:
                counts["error"] += 1
                self.stderr.write(f"media_id={probe.pk}: invalid titles or unsupported domain version")
        self.stdout.write(("apply" if options["apply"] else "dry-run") + " " + " ".join(f"{key}={value}" for key, value in counts.items()))
        if counts["error"] or counts["conflict"]:
            raise CommandError("Titles backfill has unresolved errors or concurrent changes")
