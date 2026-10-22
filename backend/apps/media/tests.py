from datetime import datetime, timedelta
from unittest.mock import patch

from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase, override_settings
from plot.test_client import CatalogClient as Client
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.providers.models import ProviderConfig

from .stats import activity_counts_by_day
from .models import (
    EpisodeWatch,
    MediaExternalId,
    MediaItem,
    MediaStructureSnapshot,
    TrackingEntry,
    TrackingEvent,
)
from .tracking import create_tracking_entry
from .tracking_schemas import TrackingEntryCreateIn
from .structures import structure_revision
from .test_support import MediaApiTestCase


class MediaApiTests(MediaApiTestCase):
    def test_entries_are_isolated_per_user(self):
        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}").status_code, 404)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}/trackings").json(), [])
        self.assertEqual(other_client.patch(f"/api/media/trackings/{self.entry.id}", "{}", content_type="application/json").status_code, 404)

    @patch("apps.providers.search.fetch_provider_detail", return_value={})
    def test_a_work_is_read_through_its_latest_playthrough(self, fetch_detail):
        TrackingEntry.objects.filter(pk=self.entry.pk).update(library_category="manga")
        TrackingEntry.objects.create(user=self.user, media=self.media, playthrough=2, status="completed", library_category="book")

        response = self.client.get(f"/api/media/items/{self.media.id}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.json()["slug"], response.json()["classification"]["override"]), ("a-book", "book"))
        self.assertNotIn("status", response.json())
        records = self.client.get(f"/api/media/items/{self.media.id}/trackings").json()
        self.assertEqual([record["scope"]["playthrough"] for record in records], [1, 2])

    def test_media_slugs_are_readable_and_unique_within_a_media_type(self):
        same_title = MediaItem.objects.create(
            media_type="book",
            title="A Book",
            release_year=2024,
            primary_provider="open-library",
            primary_provider_id="/works/OL2W",
        )
        other_type = MediaItem.objects.create(media_type="movie", title="A Book")

        self.assertEqual(self.media.slug, "a-book")
        self.assertEqual(same_title.slug, "a-book-2024")
        self.assertEqual(other_type.slug, "a-book")

    def test_existing_shared_media_is_not_overwritten_by_add_payload(self):
        response = self.add_entry(
            {
                "provider_key": "open-library",
                "provider_id": "/works/OL1W",
                "media_type": "book",
                "title": "Tampered title",
                "poster_url": "https://example.com/tampered.jpg",
            }
        )
        self.assertEqual(response.status_code, 200)
        self.media.refresh_from_db()
        self.assertEqual(self.media.title, "A Book")
        self.assertEqual(self.media.metadata["raw"]["author_name"], ["Writer"])
        self.assertEqual(self.media.metadata["raw"]["number_of_pages_median"], 300)

    def test_provider_ids_are_scoped_by_media_type(self):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={
                "display_name": "TMDB",
                "enabled": True,
                "media_types": ["movie", "tv"],
                "capabilities": ["search", "details"],
            },
        )
        base = {
            "provider_key": "tmdb",
            "provider_id": "42",
            "poster_url": "https://example.com/poster.jpg",
        }
        movie = self.add_entry({**base, "media_type": "movie", "title": "A Movie"})
        television = self.add_entry({**base, "media_type": "tv", "title": "A Series"})
        self.assertEqual(movie.status_code, 200)
        self.assertEqual(television.status_code, 200)
        self.assertNotEqual(movie.json()["media_id"], television.json()["media_id"])
        self.assertEqual(MediaItem.objects.filter(primary_provider="tmdb", primary_provider_id="42").count(), 2)

    @patch("apps.media.library_service.fetch_provider_detail", return_value={})
    def test_add_takes_back_its_provider_id_from_a_work_an_old_restore_attached_it_to(self, _fetch_detail):
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={"display_name": "TMDB", "enabled": True, "media_types": ["movie", "tv"], "capabilities": ["search", "details"]},
        )
        theatrical = MediaItem.objects.create(
            media_type="movie", title="두 개의 결말", primary_provider="tmdb", primary_provider_id="theatrical-cut",
        )
        MediaExternalId.objects.create(media=theatrical, provider="tmdb", provider_id="directors-cut", media_type="movie")

        response = self.add_entry({
            "provider_key": "tmdb", "provider_id": "directors-cut", "media_type": "movie", "title": "두 개의 결말",
        })

        self.assertEqual(response.status_code, 200)
        directors_cut = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="directors-cut")
        self.assertEqual(MediaExternalId.objects.get(provider="tmdb", provider_id="directors-cut").media, directors_cut)

    def test_add_rejects_invalid_year_and_url(self):
        base = {
            "provider_key": "open-library",
            "provider_id": "/works/OL2W",
            "media_type": "book",
            "title": "Another Book",
        }
        self.assertEqual(self.add_entry({**base, "year": -1}).status_code, 400)
        self.assertEqual(self.add_entry({**base, "poster_url": "javascript:alert(1)"}).status_code, 400)

    def test_the_library_list_can_be_read_for_one_work(self):
        other = MediaItem.objects.create(media_type="movie", title="다른 영화", primary_provider="tmdb", primary_provider_id="9")
        TrackingEntry.objects.create(user=self.user, media=other)
        TrackingEntry.objects.create(user=self.user, media=self.media, playthrough=2)
        rows = self.client.get("/api/media/library", {"media_id": self.media.id}).json()
        self.assertEqual({(row["item"]["id"], row["scope"]["playthrough"]) for row in rows}, {(self.media.id, 1), (self.media.id, 2)})
        self.assertEqual(len(self.client.get("/api/media/library").json()), 3)

    @patch("apps.media.api_routes.library.fetch_add_detail")
    def test_a_malformed_record_is_rejected_before_the_provider_is_asked(self, fetch_add_detail):
        response = self.add_entry({
            "provider_key": "anilist", "provider_id": "404", "media_type": "anime", "title": "Never Fetched",
            "status": "planned", "dates": {"started": {"date": "2025-01-01", "unknown": True}},
        })
        self.assertEqual(response.status_code, 400)
        fetch_add_detail.assert_not_called()
        self.assertFalse(MediaItem.objects.filter(primary_provider_id="404").exists())

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_endpoint_is_scoped_to_the_users_entry(self, fetch_structure):
        fetch_structure.return_value = {
            "kind": "editions",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [],
            "related": [],
        }
        response = self.client.get(f"/api/media/items/{self.media.id}/structure")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["kind"], "editions")
        cached = self.client.get(f"/api/media/items/{self.media.id}/structure")
        self.assertEqual(cached.status_code, 200)
        self.assertEqual(fetch_structure.call_count, 1)
        self.assertTrue(MediaStructureSnapshot.objects.filter(media=self.media, group_key="").exists())

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}/structure").status_code, 404)

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_batch_combines_entries_and_keeps_user_scope(self, fetch_structure):
        structure = {
            "kind": "series",
            "provider": "open-library",
            "selected_group": "",
            "groups": [],
            "items": [{"id": "edition-1"}],
            "related": [{"id": "related-1"}],
        }
        second_media = MediaItem.objects.create(
            media_type="book",
            title="Second Book",
            primary_provider="open-library",
            primary_provider_id="/works/OL2W",
        )
        TrackingEntry.objects.create(user=self.user, media=second_media)
        foreign_media = MediaItem.objects.create(media_type="book", title="Someone Else's Book", primary_provider="open-library", primary_provider_id="/works/OL3W")
        TrackingEntry.objects.create(user=self.other_user, media=foreign_media)
        MediaStructureSnapshot.objects.create(media=self.media, payload=structure, revision=structure_revision(self.media))
        MediaStructureSnapshot.objects.create(media=second_media, payload=structure, revision=structure_revision(second_media))
        MediaStructureSnapshot.objects.create(media=foreign_media, payload=structure, revision=structure_revision(foreign_media))

        response = self.client.get(f"/api/media/items/structures?ids={self.media.id},{second_media.id},{foreign_media.id}")

        self.assertEqual(response.status_code, 200)
        results = response.json()["results"]
        self.assertEqual([result["media_id"] for result in results], [self.media.id, second_media.id, foreign_media.id])
        self.assertEqual(results[0]["structure"]["kind"], "series")
        self.assertEqual(results[1]["structure"]["kind"], "series")
        self.assertEqual(results[0]["structure"]["items"], [])
        self.assertEqual(results[0]["structure"]["related"], [])
        self.assertEqual(results[2]["error"], "작품을 찾지 못했습니다")
        fetch_structure.assert_not_called()

    @patch("apps.media.structures.fetch_provider_structure")
    def test_structure_batch_does_not_hydrate_missing_snapshots(self, fetch_structure):
        response = self.client.get(f"/api/media/items/structures?ids={self.media.id}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"][0]["structure"]["kind"], "none")
        # A snapshot an older release saved in another shape is left for the work's own screen to fetch again.
        MediaStructureSnapshot.objects.create(media=self.media, payload={"kind": "series", "groups": [{"id": "1", "release_date": "2020"}]}, revision="")
        response = self.client.get(f"/api/media/items/structures?ids={self.media.id}")
        self.assertEqual(response.json()["results"][0]["structure"]["kind"], "none")
        fetch_structure.assert_not_called()

    def test_saved_anilist_detail_preserves_multiple_voice_actors(self):
        media = MediaItem.objects.create(
            media_type="anime",
            title="Two Voices",
            primary_provider="anilist",
            primary_provider_id="21827",
            metadata={
                "detail_refreshed_at": timezone.now().isoformat(),
                "raw": {
                    "characters": {"edges": [{
                        "role": "MAIN",
                        "node": {"id": 10, "name": {"full": "Hero"}},
                        "voiceActors": [
                            {
                                "id": 20,
                                "name": {"full": "Actor One", "native": "声優一"},
                                "image": {"large": "https://example.com/one.jpg"},
                                "languageV2": "Japanese",
                                "siteUrl": "https://anilist.co/staff/20",
                            },
                            {"id": 21, "name": {"full": "Actor Two"}, "languageV2": "Japanese"},
                        ],
                    }]},
                },
            },
        )
        from apps.media.credits import migrate_credits
        media.metadata = migrate_credits("anilist", "anime", media.metadata)
        media.save(update_fields=["metadata", "updated_at"])
        TrackingEntry.objects.create(user=self.user, media=media, status="planned")

        response = self.client.get(f"/api/media/items/{media.id}")

        self.assertEqual(response.status_code, 200)
        credits = response.json()["catalog"]["credits"]["characters"]["items"][0]["performances"]
        self.assertEqual([credit["performer"]["name"] for credit in credits], ["Actor One", "Actor Two"])
        self.assertEqual(credits[0]["performer"]["native_name"], "声優一")
        self.assertEqual(credits[0]["performer"]["external_url"], "https://anilist.co/staff/20")
        self.assertTrue(credits[0]["performer"]["image_url"].startswith("/images/proxy/"))

    @patch("apps.media.library_service.fetch_provider_detail", return_value={})
    def test_a_work_can_be_added_again_after_its_last_record_is_deleted(self, _fetch_detail):
        deleted = self.client.delete(
            f"/api/media/trackings/{self.entry.id}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual((deleted.json()["trackings"], deleted.json()["library"]), ([], []))
        self.assertEqual(self.client.get(f"/api/media/items/{self.media.id}").status_code, 404)
        recreated = self.add_entry({
            "provider_key": "open-library", "provider_id": "/works/OL1W", "media_type": "book", "title": "A Book",
            "status": "planned", "repeats": 2,
        })
        self.assertEqual(recreated.status_code, 200)
        self.assertEqual(recreated.json()["item"]["id"], self.media.id)
        self.assertNotIn("repeats", self.record(recreated))
        self.assertEqual(TrackingEntry.objects.get(pk=recreated.json()["entry_id"]).repeats, 1)

    def test_activity_events_capture_field_level_before_and_after_values(self):
        created = self.post_json(
            f"/api/media/trackings/{self.entry.id}/playthroughs",
            {"status": "planned", "score": 7, "progress": {"value": 1}},
        )
        self.assertEqual(created.status_code, 200)
        created_entry_id = created.json()["entry_id"]
        created_event = TrackingEvent.objects.get(entry_id=created_entry_id, kind="created")
        self.assertIsNone(created_event.payload["from"])
        self.assertEqual(created_event.payload["to"]["score"], 7.0)
        self.assertEqual(created_event.payload["to"]["playthrough"], 2)

        response = self.patch_entry(
            {
                "score": 8.5,
                "progress": {"value": 20},
                "status": "paused",
                "dates": {"started": {"date": "2025-01-02"}},
                "notes": "changed",
            }
        )
        self.assertEqual(response.status_code, 200)
        events = [event for event in self.client.get(f"/api/media/items/{self.media.id}/events").json() if event["record"]["id"] == self.entry.id]
        by_kind = {event["kind"]: event for event in events}
        self.assertEqual(by_kind["score_changed"]["change"], {"before": None, "after": 8.5})
        self.assertEqual(by_kind["progress_changed"]["change"], {"before": 12, "after": 20})
        self.assertEqual(by_kind["status_changed"]["change"]["after"], "paused")
        self.assertEqual(by_kind["started_on_changed"]["change"]["after"], "2025-01-02")
        # A response gives only whether there was a note; the stored change keeps the note for backups.
        self.assertEqual(by_kind["notes_changed"]["change"], {"before": False, "after": True})
        self.assertEqual(TrackingEvent.objects.get(id=by_kind["notes_changed"]["id"]).payload["to"], "changed")
        self.assertNotIn("payload", by_kind["notes_changed"])

        with CaptureQueriesContext(connection) as queries:
            media_events = self.client.get(f"/api/media/items/{self.media.id}/events").json()
        # Responses give no note, so the records' notes are not read either.
        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        # Each activity names its record the way the timeline does.
        self.assertEqual({event["record"]["id"] for event in media_events}, {self.entry.id, created_entry_id})
        self.assertEqual({event["record"]["playthrough"] for event in media_events}, {1, 2})
        self.assertFalse({"entry_id", "media_id", "playthrough"} & media_events[0].keys())

        other_client = Client()
        other_client.force_login(self.other_user)
        self.assertEqual(other_client.get(f"/api/media/items/{self.media.id}/events").json(), [])

        event_to_delete = by_kind["notes_changed"]
        self.assertEqual(
            other_client.delete(f"/api/media/events/{event_to_delete['id']}").status_code,
            404,
        )
        deleted = self.client.delete(
            f"/api/media/events/{event_to_delete['id']}",
            HTTP_X_CSRFTOKEN=self.csrf,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json(), {"ok": True})
        self.assertFalse(TrackingEvent.objects.filter(id=event_to_delete["id"]).exists())

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_stats_activity_groups_user_events_by_local_day(self):
        today = timezone.localdate()

        def create_event_on(target_date, *, entry=self.entry, source="patch"):
            event = TrackingEvent.objects.create(
                entry=entry,
                kind="progress_changed",
                payload={"source": source},
            )
            occurred_at = timezone.make_aware(
                datetime.combine(target_date, datetime.min.time()),
                timezone.get_current_timezone(),
            ) + timedelta(hours=12)
            TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=occurred_at)

        create_event_on(today)
        create_event_on(today)
        create_event_on(today - timedelta(days=1))
        create_event_on(today, source="metadata_sync")
        create_event_on(today - timedelta(days=371))
        other_entry = TrackingEntry.objects.create(user=self.other_user, media=self.media, progress=1)
        create_event_on(today, entry=other_entry)

        response = self.client.get("/api/media/stats/activity")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        counts = {day["date"]: day["count"] for day in payload["days"]}
        self.assertEqual(payload["start_date"], (today - timedelta(days=370)).isoformat())
        self.assertEqual(payload["end_date"], today.isoformat())
        # Only the days with activity, earliest first; the heatmap draws the rest as none.
        self.assertEqual(payload["days"], [
            {"date": (today - timedelta(days=1)).isoformat(), "count": 1}, {"date": today.isoformat(), "count": 2},
        ])
        self.assertEqual(counts[today.isoformat()], 2)
        self.assertEqual(counts[(today - timedelta(days=1)).isoformat()], 1)
        self.assertEqual(payload["total_count"], 3)
        self.assertEqual(payload["active_days"], 2)
        self.assertEqual(payload["max_count"], 2)

    def test_stats_activity_reads_only_fields_needed_for_counts(self):
        today = timezone.localdate()
        self.media.metadata = {"raw": {"payload": "x" * 10_000}}
        self.media.save(update_fields=["metadata", "updated_at"])
        self.entry.notes = "x" * 10_000
        self.entry.save(update_fields=["notes", "updated_at"])
        TrackingEvent.objects.create(
            entry=self.entry,
            kind="progress_changed",
            payload={"from": 11, "to": 12, "source": "patch"},
        )

        with CaptureQueriesContext(connection) as queries:
            counts = activity_counts_by_day(self.user, start_date=today, end_date=today)

        sql = "\n".join(query["sql"] for query in queries)
        self.assertEqual(len(queries), 3)
        self.assertNotIn('"metadata"', sql)
        self.assertNotIn('"notes"', sql)
        self.assertEqual(counts[today], 1)

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_timeline_combines_episode_watches_tracking_events_and_completion_fallbacks(self):
        # Yesterday evening, which has passed whenever the test runs.
        day = timezone.localdate() - timedelta(days=1)
        watched_at = timezone.make_aware(
            datetime.combine(day, datetime.min.time()),
            timezone.get_current_timezone(),
        ) + timedelta(hours=21)
        tv = MediaItem.objects.create(
            media_type="tv",
            title="Timeline Show",
            primary_provider="tmdb",
            primary_provider_id="88421",
            metadata={"progress_unit": "episode", "duration_minutes": 45},
        )
        parent = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            status="completed",
            finished_on=day,
        )
        season = TrackingEntry.objects.create(
            user=self.user,
            media=tv,
            parent_entry=parent,
            season_number=1,
            season_title="Season One",
            status="completed",
            finished_on=day,
            total=2,
            progress=2,
        )
        EpisodeWatch.objects.create(
            entry=season,
            episode_number=2,
            provider_episode_id="episode-2",
            watched_at=watched_at,
        )
        EpisodeWatch.objects.create(
            entry=season,
            episode_number=1,
            watched_at_unknown=True,
        )
        MediaStructureSnapshot.objects.create(
            media=tv,
            group_key="1",
            payload={
                "kind": "episodes",
                "items": [{"id": "episode-2", "number": 2, "title": "The Second Day", "duration_minutes": 52}],
            },
        )
        derived_tv_event = TrackingEvent.objects.create(
            entry=season,
            kind="progress_changed",
            payload={"from": 1, "to": 2, "source": "progress_adjustment"},
        )
        TrackingEvent.objects.filter(pk=derived_tv_event.pk).update(
            occurred_at=watched_at + timedelta(hours=1),
        )

        anime = MediaItem.objects.create(
            media_type="anime",
            title="Timeline Anime",
            primary_provider="anilist",
            primary_provider_id="99214",
            metadata={"progress_unit": "episode"},
        )
        anime_entry = TrackingEntry.objects.create(
            user=self.user,
            media=anime,
            status="in_progress",
            progress=4,
        )
        anime_event = TrackingEvent.objects.create(
            entry=anime_entry,
            kind="progress_changed",
            payload={"from": 3, "to": 4, "source": "progress_adjustment"},
        )
        TrackingEvent.objects.filter(pk=anime_event.pk).update(
            occurred_at=watched_at - timedelta(hours=1),
        )
        self.entry.status = "completed"
        self.entry.finished_on = day - timedelta(days=1)
        self.entry.save(update_fields=["status", "finished_on"])

        other_tv = TrackingEntry.objects.create(user=self.other_user, media=tv, season_number=2)
        EpisodeWatch.objects.create(entry=other_tv, episode_number=1, watched_at=watched_at)

        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/media/timeline")

        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        self.assertEqual(response.status_code, 200)
        records = response.json()["records"]
        # Each work is given once, and its activities name it by ID.
        items = {item["id"]: item for item in response.json()["items"]}
        self.assertEqual(sorted(items), sorted([tv.id, anime.id, self.media.id]))
        self.assertEqual([record["kind"] for record in records], ["episode", "progress_changed", "completed"])
        episode = records[0]
        self.assertEqual((episode["item_id"], episode["record"]["id"], episode["record"]["season_number"]), (tv.id, season.id, 1))
        self.assertEqual(episode["record"]["season"]["title"], "Season One")
        self.assertEqual(episode["occurred_on"], day.isoformat())
        self.assertEqual(episode["episode"], {"number": 2, "title": "The Second Day"})
        self.assertIsNone(episode["change"])
        anime_progress = records[1]
        self.assertEqual(anime_progress["record"]["id"], anime_entry.id)
        self.assertEqual((items[anime.id]["media_type"], items[anime.id]["progress_unit"], items[anime.id]["slug"]), ("anime", "episode", anime.slug))
        # A progress change is the value before and after; the screen reads episodes from it by the unit.
        self.assertEqual((anime_progress["episode"], anime_progress["change"]), (None, {"before": 3, "after": 4}))
        self.assertEqual(records[2]["record"]["id"], self.entry.id)
        self.assertNotIn(f"activity-{derived_tv_event.id}", {record["id"] for record in records})
        self.assertNotIn(parent.id, {record["record"]["id"] for record in records})

        activity = self.client.get("/api/media/stats/activity").json()
        counts = {row["date"]: row["count"] for row in activity["days"]}
        self.assertEqual(counts[day.isoformat()], 2)
        self.assertEqual(counts[(day - timedelta(days=1)).isoformat()], 1)

    @override_settings(TIME_ZONE="Asia/Seoul")
    def test_timeline_keeps_completion_date_for_normally_created_tracking(self):
        finished_on = timezone.localdate() - timedelta(days=30)
        media = MediaItem.objects.create(media_type="movie", title="Completed on another day")
        entry = create_tracking_entry(
            self.user,
            media,
            TrackingEntryCreateIn(status="completed", finished_on=finished_on),
        )

        response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        records = [record for record in response.json()["records"] if record["record"]["id"] == entry.id]
        self.assertEqual({record["kind"] for record in records}, {"created", "completed"})
        completion = next(record for record in records if record["kind"] == "completed")
        self.assertEqual(completion["occurred_on"], finished_on.isoformat())
        self.assertIsNone(completion["occurred_at"])

        entry.status = TrackingEntry.Status.IN_PROGRESS
        entry.save(update_fields=["status"])
        records = self.client.get("/api/media/timeline").json()["records"]
        self.assertIn(f"completion-{entry.id}", {record["id"] for record in records})

    def test_timeline_preserves_note_change_summary_without_loading_entry_notes(self):
        self.entry.notes = "x" * 10_000
        self.entry.save(update_fields=["notes"])
        event = TrackingEvent.objects.create(
            entry=self.entry,
            kind="notes_changed",
            payload={"from": "", "to": self.entry.notes, "source": "patch"},
        )

        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        self.assertNotIn('"notes"', "\n".join(query["sql"] for query in queries))
        record = next(record for record in response.json()["records"] if record["id"] == f"activity-{event.id}")
        self.assertEqual(record["change"], {"before": False, "after": True})

    def test_timeline_returns_all_records_without_pagination(self):
        events = TrackingEvent.objects.bulk_create([
            TrackingEvent(
                entry=self.entry,
                kind="progress_changed",
                payload={"from": offset, "to": offset + 1, "source": "patch"},
            )
            for offset in range(205)
        ])

        response = self.client.get("/api/media/timeline")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        returned_ids = {record["id"] for record in payload["records"]}
        self.assertTrue({f"activity-{event.id}" for event in events}.issubset(returned_ids))
        self.assertNotIn("next_cursor", payload)

class TrackingPlaythroughMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0006_trackingentry_unknown_dates")
    migrate_to = ("media", "0007_tracking_playthrough_and_activity")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        User = old_apps.get_model("auth", "User")
        MediaItem = old_apps.get_model("media", "MediaItem")
        TrackingEntry = old_apps.get_model("media", "TrackingEntry")

        user = User.objects.create(username="migration-user")
        media = MediaItem.objects.create(media_type="anime", title="Migration title")
        first_created = TrackingEntry.objects.create(user=user, media=media, repeats=2)
        second_created = TrackingEntry.objects.create(user=user, media=media, repeats=2)
        now = timezone.now()
        TrackingEntry.objects.filter(id=first_created.id).update(created_at=now)
        TrackingEntry.objects.filter(id=second_created.id).update(created_at=now - timedelta(days=1))
        self.expected_ids = [second_created.id, first_created.id]
        self.expected_created_at = {
            first_created.id: now,
            second_created.id: now - timedelta(days=1),
        }

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        self.apps = executor.loader.project_state([self.migrate_to]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_existing_entries_receive_chronological_playthroughs_and_created_events(self):
        TrackingEntry = self.apps.get_model("media", "TrackingEntry")
        TrackingEvent = self.apps.get_model("media", "TrackingEvent")
        entries = list(TrackingEntry.objects.order_by("playthrough"))
        self.assertEqual([entry.id for entry in entries], self.expected_ids)
        self.assertEqual([entry.playthrough for entry in entries], [1, 2])

        events = list(TrackingEvent.objects.filter(kind="created").order_by("entry_id"))
        self.assertEqual(len(events), 2)
        for event in events:
            self.assertEqual(event.payload["source"], "migration")
            self.assertEqual(event.payload["to"]["playthrough"], event.entry.playthrough)
            self.assertEqual(event.occurred_at, self.expected_created_at[event.entry_id])


class TVParentPlaythroughMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0015_generalize_release_events")
    migrate_to = ("media", "0018_trackingentry_unique_parent")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        User = old_apps.get_model("auth", "User")
        MediaItem = old_apps.get_model("media", "MediaItem")
        TrackingEntry = old_apps.get_model("media", "TrackingEntry")

        user = User.objects.create(username="tv-parent-migration-user")
        media = MediaItem.objects.create(media_type="tv", title="Migration TV", slug="migration-tv")
        TrackingEntry.objects.create(
            user=user,
            media=media,
            playthrough=1,
            status="completed",
            progress=8,
            total=8,
            score=8,
        )
        TrackingEntry.objects.create(
            user=user,
            media=media,
            season_number=1,
            playthrough=1,
            status="completed",
            progress=8,
            total=8,
        )
        TrackingEntry.objects.create(
            user=user,
            media=media,
            season_number=1,
            playthrough=2,
            status="completed",
            progress=8,
            total=8,
            started_on="2026-07-27",
            finished_on="2026-07-31",
        )
        TrackingEntry.objects.create(
            user=user,
            media=media,
            season_number=2,
            playthrough=1,
            status="paused",
            progress=3,
            total=10,
            score=7,
        )
        self.user_id = user.id
        self.media_id = media.id

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        self.apps = executor.loader.project_state([self.migrate_to]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_missing_parent_playthrough_is_backfilled_from_season(self):
        TrackingEntry = self.apps.get_model("media", "TrackingEntry")
        parents = list(
            TrackingEntry.objects.filter(
                user_id=self.user_id,
                media_id=self.media_id,
                season_number__isnull=True,
            ).order_by("playthrough")
        )

        self.assertEqual([entry.playthrough for entry in parents], [1, 2, 3])
        self.assertEqual(parents[1].status, "completed")
        self.assertEqual(float(parents[1].progress), 8)
        self.assertIsNone(parents[1].score)
        self.assertEqual(parents[1].started_on.isoformat(), "2026-07-27")
        self.assertEqual(parents[1].finished_on.isoformat(), "2026-07-31")
        seasons = list(
            TrackingEntry.objects.filter(
                user_id=self.user_id,
                media_id=self.media_id,
                season_number__isnull=False,
            ).order_by("season_number", "playthrough")
        )
        self.assertEqual(len({entry.parent_entry_id for entry in seasons}), 3)
        self.assertEqual(seasons[0].parent_entry_id, parents[0].id)
        self.assertEqual(seasons[1].parent_entry_id, parents[1].id)
        self.assertEqual(seasons[2].parent_entry_id, parents[2].id)
        self.assertEqual(parents[2].status, "paused")
        self.assertEqual(float(parents[2].progress), 3)
        self.assertEqual(float(parents[2].score), 7)


class MediaStructureSnapshotMigrationTests(TransactionTestCase):
    migrate_from = ("media", "0012_episodewatch_unknown_date")
    migrate_to = ("media", "0013_mediastructuresnapshot")

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_from])
        old_apps = executor.loader.project_state([self.migrate_from]).apps
        MediaItem = old_apps.get_model("media", "MediaItem")
        self.media_id = MediaItem.objects.create(
            media_type="tv",
            title="Legacy TV",
            slug="legacy-tv",
            primary_provider="tmdb",
            primary_provider_id="700",
            metadata={
                "raw": {
                    "seasons": [
                        {
                            "season_number": 1,
                            "name": "시즌 1",
                            "episode_count": 8,
                            "air_date": "2020-01-01",
                            "poster_path": "/season.jpg",
                        }
                    ]
                }
            },
        ).id

        executor = MigrationExecutor(connection)
        executor.migrate([self.migrate_to])
        self.apps = executor.loader.project_state([self.migrate_to]).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def test_existing_tv_metadata_backfills_a_base_structure_snapshot(self):
        MediaStructureSnapshot = self.apps.get_model("media", "MediaStructureSnapshot")
        snapshot = MediaStructureSnapshot.objects.get(media_id=self.media_id, group_key="")

        self.assertEqual(snapshot.revision, "legacy-groups-only")
        self.assertEqual(snapshot.payload["selected_group"], "1")
        self.assertEqual(snapshot.payload["groups"][0]["item_count"], 8)
        self.assertEqual(
            snapshot.payload["groups"][0]["poster_url"],
            "https://image.tmdb.org/t/p/w342/season.jpg",
        )
