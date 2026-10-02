"""Inspect or migrate publication facts without provider requests or tracking writes."""

from collections import Counter

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.media.media_summary import SUMMARY_FIELDS
from apps.media.models import MediaItem
from apps.media.publication import migrate_publication, migrate_publication_structure


class Command(BaseCommand):
    help = "Separate work and selected edition facts. Defaults to dry-run."

    def add_arguments(self, parser):
        mode = parser.add_mutually_exclusive_group()
        mode.add_argument("--apply", action="store_true")
        mode.add_argument("--dry-run", action="store_true")
        parser.add_argument("--batch", type=int, default=200)

    def handle(self, *args, **options):
        batch = options["batch"]
        if not 1 <= batch <= 5000:
            raise CommandError("--batch must be between 1 and 5000")
        counts = Counter(converted=0, preserved=0, current=0, conflict=0, error=0, pending=0, structures=0)
        for probe in MediaItem.objects.order_by("pk").only("id", "updated_at").iterator(chunk_size=batch):
            try:
                with transaction.atomic():
                    media = MediaItem.objects.select_for_update().get(pk=probe.pk)
                    if media.updated_at != probe.updated_at:
                        counts["conflict"] += 1
                        continue
                    year, metadata, status = migrate_publication(media.primary_provider, media.media_type, media.primary_provider_id, media.release_year, media.metadata or {})
                    counts[status] += 1
                    counts["pending"] += bool(metadata.get("publication_pending"))
                    if status != "current" and "publication" in metadata.get("legacy", {}):
                        snapshot = metadata["legacy"]["publication"]
                        snapshot["summary"] = {key: getattr(media, key).isoformat() if hasattr(getattr(media, key), "isoformat") else getattr(media, key) for key in SUMMARY_FIELDS}
                        snapshot["facets"] = [list(pair) for pair in media.facets.values_list("kind", "key")]
                    if options["apply"] and status != "current":
                        media.metadata, media.release_year = metadata, year
                        media.save(update_fields=["metadata", "release_year"])
                    if media.primary_provider == "open-library":
                        for structure in media.structure_snapshots.select_for_update().filter(payload__kind="editions"):
                            payload = migrate_publication_structure(structure.payload)
                            if payload != structure.payload:
                                counts["structures"] += 1
                                if options["apply"]:
                                    structure.payload = payload
                                    structure.save(update_fields=["payload"])
            except ValueError:
                counts["error"] += 1
                self.stderr.write(f"media_id={probe.pk}: invalid publication or unsupported domain version")
        self.stdout.write(("apply" if options["apply"] else "dry-run") + " " + " ".join(f"{key}={value}" for key, value in counts.items()))
        if counts["error"] or counts["conflict"]:
            raise CommandError("Publication backfill has unresolved errors or concurrent changes")
