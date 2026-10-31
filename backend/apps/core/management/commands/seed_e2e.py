"""Seed the throwaway stack the browser tests run against (e2e/). Refuses to run anywhere else."""

import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.core.models import UserSecurity, get_user_preferences
from apps.core.security import encrypt_secret
from apps.media.credits import set_credits
from apps.media.models import MediaItem, MediaList, MediaListItem, ReleaseEvent, TrackingEntry
from apps.media.release_dates import date_only_fields
from apps.media.release_providers.metadata import sync_metadata_release_events
from apps.providers.credits import provider_credits
from apps.media.release_store import persist_release_definitions
from apps.media.structures import store_structure_snapshot
from apps.media.tv_records import create_first_season, current_season_groups
from apps.media.tracking_rows import create_tracking_entry
from apps.media.tracking_schemas import TrackingEntryCreateIn
from apps.media.tracking_totals import sync_entry_total
from apps.providers.models import ProviderConfig

# Accounts the tests sign in as. The password comes from the e2e environment, never from here.
ACCOUNTS = ("reader@e2e.test", "other@e2e.test", "empty@e2e.test", "guarded@e2e.test")

# The guarded account signs in with an authenticator code. Its secret is a test value e2e/tests/data.ts
# shares, so the tests can make the codes.
TWO_FACTOR_SECRETS = {"guarded@e2e.test": "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"}

# The works each account tracks, with one record per playthrough in order. Provider fields stay
# blank: the stack is offline, and a provider ID would make every detail view try (and fail) a
# refresh. A TV work lists its seasons' episode counts, stored as the structure a provider would
# have returned. The tests find works by title through e2e/tests/data.ts, which must list the same
# titles. No posters, so no image host is needed.
WORKS = {
    "reader@e2e.test": [
        {"media_type": "movie", "title": "탑건: 매버릭", "total": 1, "records": [{"status": "planned"}]},
        {
            "media_type": "tv", "title": "체르노빌", "seasons": [5],
            "records": [{"status": "in_progress", "progress": 2, "repeats": 3}],
        },
        {
            "media_type": "tv", "title": "세브란스: 단절", "seasons": [9, 10],
            "records": [{"status": "in_progress", "progress": 3}],
        },
        {"media_type": "tv", "title": "중증외상센터", "seasons": [8], "records": [{"status": "in_progress", "progress": 1}]},
        {
            "media_type": "book", "title": "나미야 잡화점의 기적", "total": 456,
            # A repeats value that differs from the playthrough number (here and on 체르노빌) shows
            # whether a save overwrote it.
            "records": [
                {"status": "completed", "progress": 456, "repeats": 3},
                {"status": "in_progress", "progress": 100},
            ],
        },
        {
            "media_type": "book", "title": "해리포터와 아즈카반의 죄수", "total": 544,
            "records": [{"status": "in_progress", "progress": 120}],
        },
        # Played hours, with no total to stop at.
        {"media_type": "game", "title": "젤다의 전설 야생의 숨결", "records": [{"status": "in_progress", "progress": 12.5}]},
        # Its exact release date becomes a date-only release on the calendar.
        {
            "media_type": "movie", "title": "프로젝트 헤일메리", "total": 1, "metadata": {"release_date": "2026-03-01"},
            "records": [{"status": "completed", "progress": 1}],
        },
        # Still airing, with timed episodes either side of a month's end in Seoul and date-only ones
        # to come, the next of which the cards show.
        {
            "media_type": "anime", "title": "바이올렛 에버가든", "total": 13,
            "metadata": {"release_date": "2026-01-10", "media_status": "RELEASING"},
            "records": [{"status": "in_progress", "progress": 9}],
            "episodes": {
                10: datetime(2026, 2, 28, 14, 30, tzinfo=UTC),
                11: datetime(2026, 2, 28, 15, 30, tzinfo=UTC),
                12: 3,
                13: 10,
            },
        },
    ],
    "other@e2e.test": [
        {"media_type": "manga", "title": "안녕 에리", "total": 1, "records": [{"status": "completed", "progress": 1}]},
    ],
    # Tracks nothing, for screens that must still work with an empty library.
    "empty@e2e.test": [],
    "guarded@e2e.test": [],
}

# Manual lists by account, each with the (media type, title) of the works it holds, in order. The works
# come from WORKS; the empty account's list holds one it does not track.
LISTS = {
    "empty@e2e.test": [{"title": "나중에 볼 것", "works": [("movie", "탑건: 매버릭")]}],
}


def season_structures(episode_counts: list[int]) -> dict[str, dict]:
    """The base and per-season structures a TV provider returns, keyed by group; all aired a year ago."""
    aired = {"value": (date.today() - timedelta(days=365)).isoformat(), "precision": "day", "basis": "reported"}
    groups = [
        {
            "id": str(number), "title": f"시즌 {number}", "number": number, "item_count": count,
            "poster_url": "", "description": "", "status": "finished", "released_at": aired, "ended_at": aired,
            "rating": None, "runtime": None,
        }
        for number, count in enumerate(episode_counts, start=1)
    ]

    def structure(selected: int) -> dict:
        return {
            "kind": "episodes", "provider": "", "selected_group": str(selected), "groups": groups, "related": [],
            "items": [
                {
                    "id": f"{selected}:{episode}", "number": episode, "title": f"에피소드 {episode}",
                    "season_number": selected, "description": "", "released_at": aired,
                    "image_url": "", "external_url": "", "duration_minutes": None,
                }
                for episode in range(1, episode_counts[selected - 1] + 1)
            ],
        }

    return {"": structure(1), **{str(number): structure(number) for number in range(1, len(episode_counts) + 1)}}


def seed_schedule(media: MediaItem, episodes: dict[int, datetime | int]) -> None:
    """Store the schedule the providers would have, the way a refresh stores it.

    An episode's value is either the time it airs or, for a date-only one, how many days from today.
    The exact release date gives the work its schedule and marks it fresh, so no page asks for more.
    """
    sync_metadata_release_events([media])
    definitions = []
    for number, airs in episodes.items():
        timed = isinstance(airs, datetime)
        definitions.append({
            "source_event_id": f"e2e:{media.pk}:episode:{number}",
            "kind": ReleaseEvent.Kind.EPISODE,
            "season_number": None,
            "episode_number": number,
            "label": "",
            **(
                {"precision": ReleaseEvent.Precision.DATETIME, "airs_at": airs, "release_date": None} if timed
                else date_only_fields(timezone.localdate() + timedelta(days=airs))
            ),
        })
    if definitions:
        persist_release_definitions(media, "e2e", definitions, timezone.now())


def seed_work(user, work: dict) -> None:
    # save() fills the summary columns lists and filters read.
    media, _ = MediaItem.objects.get_or_create(
        media_type=work["media_type"], title=work["title"], primary_provider="",
        # Stored the way a provider's details are, which is where the summary columns come from.
        defaults={"metadata": {"normalized": work["metadata"]} if "metadata" in work else {}},
    )
    # Stored API facts for credits browser tests; no provider is enabled or queried.
    credits = None
    if work["title"] == "바이올렛 에버가든":
        fixture = json.loads((Path(__file__).resolve().parents[3] / "media/catalog_credits.fixture.json").read_text())
        credits = provider_credits("anilist", "anime", fixture["raw"])
    elif work["title"] == "체르노빌":
        # More people than the rail shows and than one page of the whole list holds.
        credits = provider_credits("tmdb", "tv", {"aggregate_credits": {"cast": [
            {"id": 1, "name": "Ada Park", "roles": [{"character": "연구원", "credit_id": "ada-a", "episode_count": 5}, {"character": "의사", "credit_id": "ada-b", "episode_count": 2}]},
            {"id": 2, "name": "Noah Kim", "roles": [{"character": "기자", "credit_id": "noah", "episode_count": 3}]},
            *({"id": 100 + number, "name": f"Crew {number}", "roles": [{"character": f"작업자 {number}", "credit_id": f"crew-{number}", "episode_count": 1}]} for number in range(3, 61)),
        ]}})
    if credits is not None:
        metadata = set_credits(media.metadata or {}, credits)
        if metadata != media.metadata:
            media.metadata = metadata
            media.save(update_fields=["metadata", "updated_at"])
    if TrackingEntry.objects.filter(user=user, media=media).exists():
        return
    seasons = work.get("seasons")
    if seasons:
        for group, structure in season_structures(seasons).items():
            store_structure_snapshot(media, structure, group)
    # The same steps the app takes when a work is added and when a playthrough is recorded.
    for record in work["records"]:
        payload = TrackingEntryCreateIn(
            status=record["status"], progress=record.get("progress", 0), total=work.get("total"),
        )
        entry = create_tracking_entry(user, media, payload)
        sync_entry_total(entry)
        if seasons:
            create_first_season(entry, payload, current_season_groups(media))
        if "repeats" in record:
            # Simulate an old stored count; current record inputs never write this archival value.
            TrackingEntry.objects.filter(pk__in=[entry.pk, *entry.season_entries.values_list("pk", flat=True)]).update(repeats=record["repeats"])
    if "metadata" in work:
        seed_schedule(media, work.get("episodes", {}))


class Command(BaseCommand):
    help = "Create the accounts and works the browser tests expect, and switch every provider off."

    def handle(self, *args, **options):
        if not settings.PLOT_E2E:
            raise CommandError("seed_e2e only runs in the e2e stack (PLOT_E2E=true)")
        password = settings.PLOT_E2E_PASSWORD
        if not password:
            raise CommandError("Set PLOT_E2E_PASSWORD for the seeded accounts")

        with transaction.atomic():
            # Tests must never reach a real provider, even one that needs no credentials.
            ProviderConfig.objects.update(enabled=False)
            User = get_user_model()
            for email in ACCOUNTS:
                user, _ = User.objects.get_or_create(username=email, defaults={"email": email})
                user.email = email
                user.set_password(password)
                user.save()
                preferences = get_user_preferences(user)
                preferences.setup_completed = True
                preferences.save(update_fields=["setup_completed"])
                if email in TWO_FACTOR_SECRETS:
                    # As a confirmed setup leaves it; no code has been used yet.
                    UserSecurity.objects.update_or_create(user=user, defaults={
                        "totp_secret_encrypted": encrypt_secret(TWO_FACTOR_SECRETS[email]),
                        "totp_confirmed_at": timezone.now(),
                        "totp_last_used_timecode": -1,
                    })
                for work in WORKS[email]:
                    seed_work(user, work)
            for email, lists in LISTS.items():
                user = User.objects.get(username=email)
                for seeded in lists:
                    # Like the works, a list seeded before is kept, so seeding a kept stack again adds nothing.
                    media_list, created = MediaList.objects.get_or_create(user=user, title=seeded["title"])
                    if not created:
                        continue
                    for position, (media_type, title) in enumerate(seeded["works"]):
                        media = MediaItem.objects.get(media_type=media_type, title=title, primary_provider="")
                        MediaListItem.objects.create(media_list=media_list, media=media, position=position)
        self.stdout.write(self.style.SUCCESS(f"Seeded {len(ACCOUNTS)} accounts for the browser tests"))
