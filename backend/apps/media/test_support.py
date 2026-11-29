"""A signed-in user with one book record, for tests that go through the media API."""

import json

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from plot.test_client import CatalogClient as Client, addition_request

from apps.providers.models import ProviderConfig

from .details import ingest_details
from .models import MediaItem, TrackingEntry


# TV records as the app left them before a work kept one series record: each season, and each season watched
# again, under a series record of its own that copied it. Migration 0066 and restoring a backup of the time turn
# them into the same records; both tests read these cases. Each series record is (playthrough, status, score,
# progress, total, days since added, creation source), each season (series playthrough, number, playthrough,
# status, progress, total), and `kept` is what the work's one series record holds after: status, score,
# progress, total, days since added, its creations' sources and where its progress comes from.
OLD_TV_CASES = [
    {
        # Season 2 and a special each started a series record; season 2's is kept, with the season 1 added first.
        "slug": "merged-series", "episodes": 20,
        "series": [
            (1, "completed", None, 8, 8, 30, "migration"), (2, "in_progress", 8, 3, 12, 10, "episode_watch"),
            (3, "in_progress", None, 1, 3, 5, "episode_watch"),
        ],
        "seasons": [(1, 1, 1, "completed", 8, 8), (2, 2, 1, "in_progress", 3, 12), (3, 0, 1, "in_progress", 1, 3)],
        "kept": ("in_progress", 8, 11, 20, 30, ["migration", "season_episode_watch", "season_episode_watch"], "seasons"),
    },
    {
        # Finished and scored, then the coming season added as planned: a season only planned does not speak for it.
        "slug": "waiting-series", "episodes": 17,
        "series": [(1, "completed", 6, 16, 16, 40, "create"), (2, "planned", None, 0, 1, 3, "season_tracking_created")],
        "seasons": [(1, 1, 1, "completed", 16, 16), (2, 2, 1, "planned", 0, 1)],
        "kept": ("completed", 6, 16, 17, 40, ["create", "season_tracking_created"], "seasons"),
    },
    {
        # Finished, then season 1 watched again and dropped: the work keeps what the user last left it as.
        "slug": "rewatch-dropped", "episodes": 8,
        "series": [(1, "completed", 9, 8, 8, 60, "create"), (2, "dropped", None, 3, 8, 7, "season_tracking_created")],
        "seasons": [(1, 1, 1, "completed", 8, 8), (2, 1, 2, "dropped", 3, 8)],
        "kept": ("dropped", None, 8, 8, 60, ["create", "season_tracking_created"], "seasons"),
    },
    {
        # Only its first season finished, of a long-running series: finished, as it was, short of the whole.
        "slug": "long-running", "episodes": 816,
        "series": [(1, "completed", None, 13, 13, 90, "migration")],
        "seasons": [(1, 1, 1, "completed", 13, 13)],
        "kept": ("completed", None, 13, 816, 90, ["migration"], "seasons"),
    },
    {
        # Recorded before seasons were, with only a special since: it keeps the progress the user gave it.
        "slug": "specials-only", "episodes": 40,
        "series": [(1, "in_progress", None, 5, 10, 120, "migration")],
        "seasons": [(1, 0, 1, "in_progress", 1, 3)],
        "kept": ("in_progress", None, 5, 10, 120, ["migration"], "own"),
    },
]


def stored_details(episodes: int) -> dict:
    """A TMDB series' stored details as the app keeps them."""
    raw = {"number_of_episodes": episodes}
    return ingest_details({"raw": raw}, "tmdb", "tv", raw)


def kept_values(series: TrackingEntry) -> tuple:
    """A work's one series record as OLD_TV_CASES gives it after."""
    return (
        series.status, None if series.score is None else float(series.score), float(series.progress), series.total,
        (timezone.now() - series.created_at).days,
        sorted(series.events.filter(kind="created").values_list("payload__source", flat=True)),
        series.series_progress,
    )


def tv_season(user, media: MediaItem, season_number: int, **fields) -> TrackingEntry:
    """A season record under the user's series record of a TV work, which is made when the user has none."""
    series, _ = TrackingEntry.objects.get_or_create(user=user, media=media, kind=TrackingEntry.Kind.TV_SERIES)
    return TrackingEntry.objects.create(user=user, media=media, parent_entry=series, season_number=season_number, **fields)


@override_settings(PLOT_IMAGE_ALLOWED_HOSTS=["example.com"])
class MediaApiTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user(username="media-user", password="Strong-pass-123")
        self.other_user = get_user_model().objects.create_user(username="other-user", password="Strong-pass-123")
        ProviderConfig.objects.update_or_create(
            provider_key="open-library",
            defaults={
                "display_name": "Open Library",
                "enabled": True,
                "media_types": ["book"],
                "capabilities": ["search", "details"],
            },
        )
        self.media = MediaItem.objects.create(
            media_type="book",
            title="A Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL1W",
            metadata={"raw": {"author_name": ["Writer"], "number_of_pages_median": 300}},
        )
        self.entry = TrackingEntry.objects.create(user=self.user, media=self.media, status="in_progress", progress=12)
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/api/auth/csrf")
        self.csrf = self.client.cookies["csrftoken"].value

    def patch_entry(self, payload: dict, entry=None):
        return self.client.patch(
            f"/api/media/trackings/{(entry or self.entry).id}",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def add_entry(self, payload: dict):
        return self.client.post(
            "/api/media/library",
            data=json.dumps(addition_request(payload)),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def record(self, response, entry_id: int | None = None) -> dict:
        """One record in a tracking change response: the one it created or changed by default."""
        entry_id = response.json()["entry_id"] if entry_id is None else entry_id
        return next(record for record in response.json()["trackings"] if record["id"] == entry_id)

    def summary(self, response, entry_id: int | None = None) -> dict:
        """One library summary in a change response, the test's own record by default."""
        entry_id = self.entry.id if entry_id is None else entry_id
        return next(summary for summary in response.json()["library"] if summary["id"] == entry_id)

    def post_json(self, path: str, payload: dict):
        return self.client.post(
            path,
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=self.csrf,
        )


def library_list(client, user) -> list[dict]:
    """Every work's library rows, a work at a time as the one-work route gives them, the works by title."""
    media_ids = TrackingEntry.objects.filter(user=user).order_by("media__title", "media_id").values_list("media_id", flat=True)
    return [row for media_id in dict.fromkeys(media_ids) for row in client.get("/api/media/library", {"media_id": media_id}).json()]
