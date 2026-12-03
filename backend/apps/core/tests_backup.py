"""Exercise backing a library up to a file and restoring it."""

import json
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from plot.test_client import CatalogClient as Client
from django.utils import timezone

from apps.media.models import EpisodeWatch, MediaExternalId, MediaItem, MediaList, MediaListItem, TrackingEntry, TrackingEvent
from apps.media.tv_records import create_season_tracking
from apps.media.test_support import OLD_TV_CASES, kept_values, stored_details
from apps.media.tracking_schemas import TrackingEntryCreateIn

from .api_errors import ApiError
from .data_transfer import export_user_data, import_user_data
from .data_transfer_validation import validate_backup_document
from .models import get_user_preferences
from .test_support import SettingsApiTestCase


class BackupFileApiTests(SettingsApiTestCase):
    def a_library_to_back_up(self):
        preferences = get_user_preferences(self.user)
        preferences.language = "en"
        preferences.library_sort = "progress"
        preferences.home_sections = [{"key": "recent", "limit": 8}]
        preferences.save(update_fields=["language", "library_sort", "home_sections", "updated_at"])
        self.media = MediaItem.objects.create(
            media_type="tv", title="Backup TV", primary_provider="tmdb", primary_provider_id="backup-tv", metadata={"overview": "backup"},
        )
        parent = TrackingEntry.objects.create(user=self.user, media=self.media, status="in_progress", progress=2, total=8)
        entry = TrackingEntry.objects.create(
            user=self.user, media=self.media, parent_entry=parent, season_number=1, season_title="시즌 1",
            status="in_progress", progress=2, total=8, notes="keep this",
        )
        self.watched_at = timezone.now() - timedelta(days=2)
        EpisodeWatch.objects.create(entry=entry, episode_number=2, provider_episode_id="episode-2", watched_at=self.watched_at)
        event = TrackingEvent.objects.create(entry=entry, kind="progress_changed", payload={"from": 1, "to": 2})
        self.occurred_at = timezone.now() - timedelta(days=1)
        TrackingEvent.objects.filter(pk=event.pk).update(occurred_at=self.occurred_at)
        self.media_list = MediaList.objects.create(user=self.user, title="다시 볼 작품", description="백업할 리스트")
        MediaListItem.objects.create(media_list=self.media_list, media=self.media, position=0)
        exported = self.client.get("/api/auth/data/export")
        self.assertEqual(exported.status_code, 200)
        return exported

    def another_user_with_a_library(self):
        """A user to restore into, who already has a record and a list with the same title."""
        self.imported_user = get_user_model().objects.create_user(username="import-user", email="import@example.com", password="Strong-pass-123")
        self.imported_client = Client(enforce_csrf_checks=True)
        self.imported_client.force_login(self.imported_user)
        self.imported_client.get("/api/auth/csrf")
        self.untouched_media = MediaItem.objects.create(media_type="movie", title="Untouched movie")
        self.untouched_entry = TrackingEntry.objects.create(user=self.imported_user, media=self.untouched_media, status="planned")
        self.same_title_list = MediaList.objects.create(user=self.imported_user, title="다시 볼 작품", description="기존 사용자의 리스트")
        MediaListItem.objects.create(media_list=self.same_title_list, media=self.untouched_media, position=0)

    def upload(self, content, client=None):
        client = client or self.client
        return client.post(
            "/api/auth/data/import",
            data={"file": SimpleUploadedFile("plot-backup.json", content, content_type="application/json")},
            HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
        )

    def test_an_export_holds_the_library_without_account_secrets(self):
        exported = self.a_library_to_back_up()
        self.assertIn("attachment;", exported["Content-Disposition"])
        payload = json.loads(exported.content)
        self.assertEqual((payload["format"], payload["version"]), ("plot-data-export", 3))
        self.assertNotIn("locale", payload["preferences"])
        self.assertEqual(payload["preferences"]["language"], "en")
        self.assertEqual(payload["preferences"]["library_sort"], "progress")
        self.assertEqual((len(payload["media"]), len(payload["trackings"])), (1, 2))
        self.assertEqual(payload["lists"][0]["title"], "다시 볼 작품")
        self.assertEqual(payload["lists"][0]["items"], [{"media_ref": "media-1"}])
        self.assertNotIn("email", payload)
        self.assertNotIn("password", exported.content.decode("utf-8"))

    def test_an_import_restores_the_library_beside_what_the_user_has(self):
        exported = self.a_library_to_back_up()
        self.another_user_with_a_library()

        # A backup from before the region setting was dropped still holds it, and it is passed over.
        document = json.loads(exported.content)
        document["preferences"]["locale"] = "ja-JP"

        imported = self.upload(json.dumps(document).encode(), self.imported_client)

        self.assertEqual(imported.status_code, 200)
        self.assertEqual(imported.json(), {"media_count": 1, "tracking_count": 2, "episode_watch_count": 1, "event_count": 1})
        entry = TrackingEntry.objects.get(user=self.imported_user, media=self.media, season_number=1)
        self.assertEqual((entry.status, entry.notes), ("in_progress", "keep this"))
        self.assertIsNotNone(entry.parent_entry_id)
        watch = entry.episode_watches.get()
        self.assertEqual((watch.episode_number, watch.watched_at), (2, self.watched_at))
        event = entry.events.get()
        self.assertEqual((event.payload, event.occurred_at), ({"from": 1, "to": 2}, self.occurred_at))
        preferences = get_user_preferences(self.imported_user)
        self.assertEqual((preferences.language, preferences.library_sort), ("en", "progress"))
        self.assertEqual(preferences.home_sections, [{"key": "recent", "limit": 8}])
        restored_list = MediaList.objects.get(user=self.imported_user, backup_id=self.media_list.backup_id)
        self.assertEqual(restored_list.description, "백업할 리스트")
        self.assertEqual(restored_list.items.get().media, entry.media)
        # What the user already had stays as it was, even a list with the same title.
        self.assertTrue(TrackingEntry.objects.filter(pk=self.untouched_entry.pk, status="planned").exists())
        self.same_title_list.refresh_from_db()
        self.assertEqual(self.same_title_list.description, "기존 사용자의 리스트")
        self.assertEqual(self.same_title_list.items.get().media, self.untouched_media)

    def test_importing_the_same_file_again_adds_nothing(self):
        exported = self.a_library_to_back_up()
        self.another_user_with_a_library()
        self.assertEqual(self.upload(exported.content, self.imported_client).status_code, 200)

        self.assertEqual(self.upload(exported.content, self.imported_client).status_code, 200)

        self.assertEqual(TrackingEntry.objects.filter(user=self.imported_user, media=self.media).count(), 2)
        entry = TrackingEntry.objects.get(user=self.imported_user, media=self.media, season_number=1)
        self.assertEqual((entry.episode_watches.count(), entry.events.count()), (1, 1))
        self.assertEqual(MediaList.objects.filter(user=self.imported_user, title="다시 볼 작품").count(), 2)
        self.assertEqual(MediaList.objects.filter(user=self.imported_user, backup_id=self.media_list.backup_id).count(), 1)

    def test_a_file_that_is_not_readable_json_is_refused(self):
        # Not JSON, and JSON Python reads but cannot store or read: NaN, Infinity and an integer too long to read.
        for name, content in [("invalid", b"not-json"), ("nan", b'{"a": NaN}'), ("infinity", b'{"a": -Infinity}'),
                              ("long-integer", b'{"a": ' + b"9" * 5000 + b"}"), ("deep", b"[" * 100_000 + b"]" * 100_000),
                              # A NUL character or half of a character, which PostgreSQL cannot store, anywhere.
                              ("nul", b'{"format": "plot-data-export", "media": [{"title": "a\\u0000b"}]}'),
                              ("half", b'{"format": "plot-data-export", "media": [{"title": "a\\ud800b"}]}')]:
            with self.subTest(name=name):
                response = self.upload(content)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["code"], "backup_file_not_json")

    def test_a_file_of_another_format_is_refused(self):
        document = {"format": "other", "version": 1, "preferences": {}, "media": [], "trackings": []}
        self.assertEqual(self.upload(json.dumps(document).encode()).status_code, 400)

    def test_a_file_with_a_value_of_the_wrong_type_is_refused(self):
        document = {
            "format": "plot-data-export", "version": 1, "preferences": {},
            "media": [{"ref": "media-1", "media_type": "movie", "title": "Invalid value", "external_ids": []}],
            "trackings": [{"media_ref": "media-1", "status": "planned", "playthrough": 1, "started_on": []}],
        }
        self.assertEqual(self.upload(json.dumps(document).encode()).status_code, 400)


class BackupRestoreTests(SettingsApiTestCase):
    def test_backup_validation_reports_duplicate_references_and_invalid_dates_before_apply(self):
        duplicate = {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {},
            "media": [
                {"ref": "same", "media_type": "movie", "title": "First"},
                {"ref": "same", "media_type": "movie", "title": "Second"},
            ],
            "trackings": [],
        }
        with self.assertRaisesMessage(ApiError, "backup_file_invalid"):
            validate_backup_document(duplicate)

        invalid_date = {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {},
            "media": [{"ref": "media-1", "media_type": "movie", "title": "Movie"}],
            "trackings": [{
                "media_ref": "media-1",
                "status": "planned",
                "playthrough": 1,
                "started_on": "2026-02-30",
            }],
        }
        with self.assertRaisesMessage(ApiError, "backup_file_invalid"):
            validate_backup_document(invalid_date)

    def backup_with_tracking(self, **tracking):
        return {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {},
            "media": [{"ref": "media-1", "media_type": "movie", "title": "복원할 영화", "slug": "restore-movie"}],
            "trackings": [{"media_ref": "media-1", "status": "completed", "playthrough": 1, **tracking}],
        }

    def import_backup(self, user, document):
        return import_user_data(user, document, validate_home_sections=lambda value: value, validate_avatar=lambda value: value)

    def test_restored_work_gives_up_an_address_another_type_holds(self):
        MediaItem.objects.create(media_type="book", title="복원할 영화", slug="restore-movie", primary_provider="yes24", primary_provider_id="1")
        document = self.backup_with_tracking()
        document["media"][0].update({"primary_provider": "tmdb", "primary_provider_id": "2"})
        self.import_backup(self.user, document)
        movie = MediaItem.objects.get(media_type="movie")
        self.assertNotEqual(movie.slug, "restore-movie")
        self.assertEqual(movie.previous_slugs, ["restore-movie"])

    def test_file_from_before_the_rename_finds_a_work_without_a_provider(self):
        work = MediaItem.objects.create(media_type="movie", title="복원할 영화", slug="restore-movie-2", previous_slugs=["restore-movie"])
        self.import_backup(self.user, self.backup_with_tracking())
        self.assertEqual(MediaItem.objects.filter(media_type="movie").count(), 1)
        self.assertTrue(TrackingEntry.objects.filter(user=self.user, media=work).exists())

    def test_older_file_moves_the_address_in_its_metadata(self):
        document = self.backup_with_tracking()
        document["media"][0].update({"slug": "restore-movie-2", "metadata": {"restored_from_slug": "restore-movie"}})
        self.import_backup(self.user, document)
        work = MediaItem.objects.get(media_type="movie")
        self.assertEqual(work.previous_slugs, ["restore-movie"])
        self.assertNotIn("restored_from_slug", work.metadata)

    def test_current_address_wins_over_an_address_given_up(self):
        MediaItem.objects.create(media_type="movie", title="옛 작품", slug="restore-movie-2", previous_slugs=["restore-movie"])
        current = MediaItem.objects.create(media_type="movie", title="지금 작품", slug="restore-movie")
        self.import_backup(self.user, self.backup_with_tracking())
        self.assertTrue(TrackingEntry.objects.filter(user=self.user, media=current).exists())

    def test_backup_keeps_the_address_a_work_gave_up(self):
        work = MediaItem.objects.create(media_type="anime", title="되돌아보기", slug="look-back-2024", previous_slugs=["first-look", "look-back"])
        TrackingEntry.objects.create(user=self.user, media=work, status="planned")
        exported = export_user_data(self.user)
        work_out = next(item for item in exported["media"] if item["slug"] == "look-back-2024")
        self.assertEqual(work_out["previous_slugs"], ["first-look", "look-back"])

    def test_backup_activity_changes_hold_plain_values(self):
        created = {"kind": "created", "payload": {"from": None, "to": {"status": "completed", "playthrough": 1}}}
        scored = {"kind": "score_changed", "payload": {"from": 7, "to": 8.5}}
        validate_backup_document(self.backup_with_tracking(events=[created, scored]))
        # A change holding a structure could not be given as the change's before and after values.
        for value in ({"score": 8}, [8]):
            with self.subTest(value=value), self.assertRaisesMessage(ApiError, "backup_file_invalid"):
                validate_backup_document(self.backup_with_tracking(events=[{"kind": "score_changed", "payload": {"from": 7, "to": value}}]))

    def test_restored_activity_events_keep_the_shape_the_app_saves(self):
        events = [
            {"kind": "created", "payload": {"field": "tracking", "from": None, "source": "create",
                                            "to": {"status": "planned", "progress": 0.0, "score": None, "playthrough": 1, "cover": "x"}}},
            {"kind": "progress_changed", "payload": {"field": "progress", "from": 3.0, "to": 4.0, "source": "progress_adjustment",
                                                     "requested_delta": 1, "applied_delta": 1, "note": "dropped"}},
            {"kind": "status_changed", "payload": {"from": "planned", "to": "completed", "source": "patch"}},
            {"kind": "started_on_changed", "payload": {"field": "started_on", "from": None, "to": "2026-10-01", "source": "patch"}},
        ]
        self.import_backup(self.user, self.backup_with_tracking(events=events))
        # Events the app could have saved come back as they were, other plain keys included.
        self.assertEqual(
            list(TrackingEvent.objects.filter(entry__user=self.user).order_by("id").values_list("kind", "payload")),
            [(event["kind"], event["payload"]) for event in events],
        )

    def test_restored_progress_changes_hold_values_activity_can_compare(self):
        values = [("10", 12), (" 7.5 ", 3), (True, -1), (10**309, 5), ("많이", 10_000_001), (None, 2)]
        events = [{"kind": "progress_changed", "payload": {"from": before, "to": after, "source": "patch"}} for before, after in values]
        self.import_backup(self.user, self.backup_with_tracking(events=events))
        # Text holding a progress value becomes that number; anything outside the range is none.
        self.assertEqual(
            list(TrackingEvent.objects.filter(entry__user=self.user).order_by("id").values_list("payload", flat=True)),
            [{"from": before, "to": after, "source": "patch"}
             for before, after in [(10.0, 12), (7.5, 3), (None, None), (None, 5), (None, None), (None, 2)]],
        )

    def test_backup_activity_changes_must_be_plain_values_while_other_keys_stay(self):
        kept = [
            # Kinds the app no longer writes, and whatever a creation recorded, come back as they were.
            {"kind": "rating_changed", "payload": {"from": 1, "to": "2", "source": "legacy"}},
            {"kind": "created", "payload": {"from": None, "to": {"status": "planned", "tags": ["a"], "repeats": 0}}},
            {"kind": "status_changed", "payload": {"from": "planned", "to": "watching", "context": {"device": "tv"}}},
        ]
        self.import_backup(self.user, self.backup_with_tracking(events=kept))
        self.assertEqual(
            list(TrackingEvent.objects.filter(entry__user=self.user).order_by("id").values_list("kind", "payload")),
            [(event["kind"], event["payload"]) for event in kept],
        )
        for value in ([8], {"score": 8}, float("nan")):
            event = {"kind": "score_changed", "payload": {"from": 7, "to": value}}
            with self.subTest(value=value), self.assertRaisesMessage(ApiError, "backup_file_invalid"):
                validate_backup_document(self.backup_with_tracking(events=[event]))

    def test_backup_records_restore_any_repeat_count_the_database_holds(self):
        # Nothing reads the old repeat count any more, so a record holding 0 still restores.
        self.import_backup(self.user, self.backup_with_tracking(repeats=0))
        self.assertEqual(TrackingEntry.objects.get(user=self.user, media__title="복원할 영화").repeats, 0)

    def test_restored_tmdb_titles_are_stored_clean(self):
        document = {
            "format": "plot-data-export", "version": 2, "preferences": {},
            # A backup of the current release names the title contract its original title follows.
            "media": [{"ref": "media-1", "media_type": "movie", "title": "밤의 항구 - Night Harbor", "original_title": "Night Harbor",
                       "primary_provider": "tmdb", "primary_provider_id": "75", "metadata": {"contract_versions": {"titles": 2}}}],
            "trackings": [{"media_ref": "media-1", "status": "planned", "playthrough": 1}],
        }
        self.import_backup(self.user, document)
        self.assertEqual(MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="75").title, "밤의 항구")

    def test_backup_tracking_values_the_app_refuses_are_refused(self):
        for tracking, _reason in [
            ({"score": 99}, "평점 값이 올바르지 않습니다"),
            ({"started_on": "2026-09-28", "finished_on": "2026-09-01"}, "시작 날짜와 종료 날짜 값이 올바르지 않습니다"),
            ({"total": 10_000_001}, "전체 분량 값이 올바르지 않습니다"),
            # Beyond what the database's integer columns hold.
            ({"repeats": 2**31}, "반복 횟수 값이 올바르지 않습니다"),
            ({"playthrough": 2**40}, "회차 값이 올바르지 않습니다"),
            ({"notes": "x" * 20_001}, "메모 값이 올바르지 않습니다"),
            # Nothing done is dated ahead of now.
            ({"finished_on": (timezone.localdate() + timedelta(days=3)).isoformat()}, "시작 날짜와 종료 날짜 값이 올바르지 않습니다"),
            (
                {"episode_watches": [{"episode_number": 1, "watched_at": (timezone.now() + timedelta(hours=1)).isoformat()}]},
                "시청 시각 값이 올바르지 않습니다",
            ),
        ]:
            with self.subTest(fields=sorted(tracking)), self.assertRaisesMessage(ApiError, "backup_file_invalid"):
                validate_backup_document(self.backup_with_tracking(**tracking))

    def test_a_restored_works_records_share_one_category(self):
        document = self.backup_with_tracking(library_category="anime")
        document["trackings"].append({"media_ref": "media-1", "status": "in_progress", "playthrough": 2, "library_category": ""})
        self.import_backup(self.user, document)
        self.assertEqual(
            sorted(TrackingEntry.objects.filter(user=self.user, media__title="복원할 영화").values_list("playthrough", "library_category")),
            [(1, ""), (2, "")],
        )

        # Restored beside the user's own records of the work, filed elsewhere since: the backup's filing comes back.
        TrackingEntry.objects.filter(user=self.user, media__title="복원할 영화").update(library_category="book")
        later = self.backup_with_tracking(library_category="")
        later["trackings"][0]["playthrough"] = 3
        self.import_backup(self.user, later)
        self.assertEqual(
            set(TrackingEntry.objects.filter(user=self.user, media__title="복원할 영화").values_list("library_category", flat=True)),
            {""},
        )

    def restored(self, **tracking):
        self.import_backup(self.user, self.backup_with_tracking(**tracking))
        return TrackingEntry.objects.get(user=self.user, media__title="복원할 영화")

    def test_restored_progress_is_held_to_the_total(self):
        restored = self.restored(status="in_progress", progress=12, total=2, score=8.5)
        self.assertEqual((restored.progress, restored.total, restored.score), (Decimal("2.0"), 2, Decimal("8.5")))

    def test_a_restored_completion_covers_its_whole_total(self):
        self.assertEqual(self.restored(progress=5, total=12).progress, Decimal("12.0"))
        self.assertEqual(self.restored(status="in_progress", progress=5, total=12).progress, Decimal("5.0"))

    def test_restored_progress_too_large_to_round_is_capped(self):
        self.assertEqual(self.restored(progress=1e27).progress, Decimal(10_000_000))

    def test_a_restored_unknown_date_holds_no_date_and_skips_the_order_check(self):
        restored = self.restored(started_on="2026-09-28", started_on_unknown=True, finished_on="2026-09-01", finished_on_unknown=False)
        self.assertEqual((restored.started_on, restored.started_on_unknown, restored.finished_on), (None, True, date(2026, 9, 1)))

    def old_backup(self, version=2):
        # The same records 0066 merges (OLD_TV_CASES), as a backup of the time holds them.
        media, trackings = [], []
        for case in OLD_TV_CASES:
            media.append({
                "ref": case["slug"], "media_type": "tv", "title": case["slug"], "slug": case["slug"],
                "primary_provider": "tmdb", "primary_provider_id": case["slug"], "metadata": stored_details(case["episodes"]),
            })
            for playthrough, status, score, progress, total, days, source in case["series"]:
                trackings.append({
                    "media_ref": case["slug"], "playthrough": playthrough, "status": status, "score": score,
                    "progress": progress, "total": total,
                    "created_at": (timezone.now() - timedelta(days=days, hours=1)).isoformat(),
                    "events": [{"kind": "created", "payload": {"from": None, "to": {}, "source": source}}],
                })
            for parent, number, playthrough, status, progress, total in case["seasons"]:
                trackings.append({
                    "media_ref": case["slug"], "season_number": number, "playthrough": playthrough,
                    "parent_playthrough": parent, "status": status, "progress": progress, "total": total,
                    # The user added season 2 themselves, as migration 0066's cases have it.
                    "events": [{"kind": "created", "payload": {"from": None, "to": {}, "source": "season_tracking_created"}}]
                    if (case["slug"], number) == ("merged-series", 2) else [],
                })
        # Rows no kind fits, which the importer of the time kept: a season number on a book, and a TV season no series
        # record holds.
        media += [
            {"ref": "book", "media_type": "book", "title": "다시 읽은 책", "slug": "reread-book"},
            {"ref": "unheld", "media_type": "tv", "title": "상위 없는 시즌", "slug": "unheld-season"},
        ]
        trackings += [
            {"media_ref": "book", "playthrough": 1, "status": "completed"},
            {"media_ref": "book", "season_number": 1, "season_title": "1권", "playthrough": 1, "status": "in_progress"},
            {
                "media_ref": "unheld", "season_number": 1, "playthrough": 1, "status": "completed", "score": 7, "progress": 6,
                "total": 6, "library_category": "anime", "repeats": 2,
                "created_at": (timezone.now() - timedelta(days=50, hours=1)).isoformat(),
                "updated_at": (timezone.now() - timedelta(days=40, hours=1)).isoformat(),
            },
        ]
        # Times a file gives, so restoring it again has none to take from the clock.
        moment = (timezone.now() - timedelta(days=2)).isoformat()
        for tracking in trackings:
            tracking.setdefault("updated_at", moment)
            for event in tracking.get("events", []):
                event["occurred_at"] = moment
        return {"format": "plot-data-export", "version": version, "preferences": {}, "media": media, "trackings": trackings}

    def test_a_merged_tv_work_takes_the_category_of_the_series_record_kept(self):
        document = self.old_backup()
        for tracking in document["trackings"]:
            if tracking["media_ref"] == "merged-series" and "season_number" not in tracking:
                # Playthrough 2 is the one kept; the others fold into it.
                tracking["library_category"] = "anime" if tracking["playthrough"] == 2 else "movie"

        self.import_backup(self.user, document)

        self.assertEqual(
            set(TrackingEntry.objects.filter(user=self.user, media__slug="merged-series").values_list("library_category", flat=True)),
            {"anime"},
        )

    def test_a_backup_from_before_one_series_record_restores_as_the_migration_merges(self):
        document = self.old_backup()

        self.import_backup(self.user, document)

        book = TrackingEntry.objects.filter(user=self.user, media__slug="reread-book")
        self.assertEqual(
            sorted(book.values_list("kind", "season_number", "playthrough", "status")),
            [("work", None, 1, "completed"), ("work", None, 2, "in_progress")],
        )
        unheld = TrackingEntry.objects.get(user=self.user, media__slug="unheld-season", kind=TrackingEntry.Kind.TV_SEASON)
        made = unheld.parent_entry
        self.assertEqual(
            (made.status, made.score, made.library_category, made.repeats),
            ("completed", 7, "anime", 2),
        )
        # Added when the season was and last changed when it was, not when the restore made the series record.
        self.assertEqual([(timezone.now() - made.created_at).days, (timezone.now() - made.updated_at).days], [50, 40])

        for case in OLD_TV_CASES:
            with self.subTest(case=case["slug"]):
                series = TrackingEntry.objects.get(user=self.user, kind=TrackingEntry.Kind.TV_SERIES, media__slug=case["slug"])
                self.assertEqual(kept_values(series), case["kept"])
                self.assertEqual(series.season_entries.count(), len(case["seasons"]))

        # Events kept who made them as the migration gives stored ones.
        self.assertEqual(
            sorted(
                TrackingEvent.objects.filter(entry__user=self.user, entry__media__slug="merged-series", kind="created")
                .values_list("entry__kind", "payload__source", "origin")
            ),
            [
                ("tv_season", "season_tracking_created", "user"), ("tv_series", "migration", "user"),
                ("tv_series", "season_episode_watch", "season"), ("tv_series", "season_episode_watch", "season"),
            ],
        )

        # Restoring the same file again lands on the same records.
        before = sorted(TrackingEntry.objects.filter(user=self.user).values_list("media__slug", "kind", "season_number", "playthrough"))
        self.import_backup(self.user, document)
        after = sorted(TrackingEntry.objects.filter(user=self.user).values_list("media__slug", "kind", "season_number", "playthrough"))
        self.assertEqual(after, before)

    def restored_copy(self, document, username):
        """What a new account holds after restoring the file, as a backup, without the time it was made."""
        user = get_user_model().objects.create_user(username=username)
        self.import_backup(user, document)
        return user, self.without_export_time(export_user_data(user))

    def provider_work(self, media_type, slug, **fields):
        """A work as the app stores it, with the provider identity a restore gives it too."""
        media = MediaItem.objects.create(
            media_type=media_type, title=slug, slug=slug, primary_provider="tmdb", primary_provider_id=slug, **fields,
        )
        MediaExternalId.objects.create(media=media, provider="tmdb", provider_id=slug, media_type=media_type)
        return media

    def without_export_time(self, document):
        return {key: value for key, value in document.items() if key != "exported_at"}

    def test_a_tv_library_comes_back_from_its_backup_as_it_was(self):
        media = self.provider_work("tv", "rewatched-drama", metadata=stored_details(20))
        long_ago = timezone.now() - timedelta(days=30)
        series = TrackingEntry.objects.create(
            user=self.user, media=media, status="in_progress", score=8, notes="다시 보는 중", total=20, progress=10,
            started_on=date(2026, 1, 2), finished_on_unknown=True, library_category="anime", repeats=1,
        )
        seasons = {
            (1, 1): {"status": "completed", "progress": 10, "total": 10, "finished_on": date(2026, 2, 1), "score": 9},
            (1, 2): {"status": "in_progress", "progress": 3, "total": 10, "notes": "두 번째"},
            (2, 1): {"status": "planned", "total": 10, "started_on_unknown": True},
            (0, 1): {"status": "in_progress", "progress": 1, "total": 3},
        }
        records = {
            key: TrackingEntry.objects.create(
                user=self.user, media=media, parent_entry=series, season_number=key[0], playthrough=key[1],
                season_title=f"시즌 {key[0]}", library_category="anime", **fields,
            )
            for key, fields in seasons.items()
        }
        EpisodeWatch.objects.create(entry=records[1, 2], episode_number=1, provider_episode_id="e1", watched_at=long_ago)
        EpisodeWatch.objects.create(entry=records[1, 2], episode_number=1, provider_episode_id="e1", watched_at_unknown=True)
        for entry, origin, source in (
            (series, "user", "create"), (series, "season", "episode_watch"), (series, "provider", "metadata_sync"),
            (records[1, 1], "user", "season_tracking_created"),
        ):
            TrackingEvent.objects.create(entry=entry, kind="status_changed", payload={"from": "planned", "to": "in_progress", "source": source}, origin=origin)
        own = TrackingEntry.objects.create(
            user=self.user, status="in_progress", progress=4, total=12, series_progress="own",
            media=self.provider_work("tv", "own-progress", metadata=stored_details(12)),
        )
        TrackingEntry.objects.create(user=self.user, media=own.media, parent_entry=own, season_number=0, status="planned")
        film = self.provider_work("movie", "round-trip-film")
        TrackingEntry.objects.create(user=self.user, media=film, status="completed")
        TrackingEntry.objects.create(user=self.user, media=film, status="completed", playthrough=2, notes="두 번째 관람")
        TrackingEntry.objects.filter(pk__in=[series.pk, records[1, 2].pk]).update(created_at=long_ago, updated_at=long_ago)

        original = export_user_data(self.user)
        _, restored = self.restored_copy(original, "round-trip")
        self.assertEqual(restored, self.without_export_time(original))

    def test_a_file_of_every_old_version_settles_on_one_backup(self):
        for version in (1, 2):
            with self.subTest(version=version):
                document = self.old_backup(version)
                user, restored = self.restored_copy(document, f"old-{version}")
                self.assertEqual(restored["version"], 3)
                self.assertEqual(self.restored_copy(restored, f"old-{version}-again")[1], restored)

                # Restoring the file again, or what it became, changes nothing.
                for again in (document, restored):
                    self.import_backup(user, again)
                    self.assertEqual(self.without_export_time(export_user_data(user)), restored)

    def test_restoring_a_backup_undoes_what_changed_since(self):
        media = self.provider_work("tv", "undone", metadata=stored_details(20))
        series = TrackingEntry.objects.create(user=self.user, media=media, status="in_progress", total=20, progress=3)
        season = TrackingEntry.objects.create(
            user=self.user, media=media, parent_entry=series, season_number=1, status="in_progress", progress=3, total=10,
        )
        TrackingEvent.objects.create(entry=series, kind="created", payload={"from": None, "to": {}, "source": "create"})
        document = export_user_data(self.user)

        TrackingEntry.objects.filter(pk=season.pk).update(progress=9, status="paused")
        TrackingEntry.objects.filter(pk=series.pk).update(progress=9, status="completed")
        TrackingEvent.objects.create(entry=series, kind="status_changed", payload={"from": "in_progress", "to": "completed", "source": "patch"})

        self.import_backup(self.user, document)
        self.assertEqual(self.without_export_time(export_user_data(self.user)), self.without_export_time(document))

    def test_a_season_started_after_a_backup_keeps_counting_through_its_restore(self):
        media = self.provider_work("tv", "own-then-seasons", metadata=stored_details(20))
        series = TrackingEntry.objects.create(
            user=self.user, media=media, status="in_progress", total=20, progress=4, series_progress="own",
        )
        document = export_user_data(self.user)
        with patch("apps.media.tv_records.get_or_refresh_structure", return_value={"groups": [{"number": 1, "item_count": 10}]}):
            create_season_tracking(self.user, series.id, 1, TrackingEntryCreateIn(status="in_progress", progress=2))

        self.import_backup(self.user, document)

        series.refresh_from_db()
        self.assertEqual((series.series_progress, series.total, float(series.progress)), ("seasons", 20, 2))

    def test_who_made_each_event_survives_a_backup_round_trip(self):
        media = MediaItem.objects.create(media_type="tv", title="출처를 남긴 드라마", primary_provider="tmdb", primary_provider_id="origin-tv")
        series = TrackingEntry.objects.create(user=self.user, media=media, status="in_progress", progress=1, total=2)
        # The series following its season keeps the user's own source, which only its origin tells apart.
        for origin, source in (("user", "patch"), ("season", "patch"), ("provider", "metadata_sync")):
            TrackingEvent.objects.create(entry=series, kind="total_changed", payload={"from": 1, "to": 2, "source": source}, origin=origin)

        restored_user = get_user_model().objects.create_user(username="origin-restore")
        self.import_backup(restored_user, export_user_data(self.user))

        self.assertEqual(
            sorted(TrackingEvent.objects.filter(entry__user=restored_user).values_list("payload__source", "origin")),
            [("metadata_sync", "provider"), ("patch", "season"), ("patch", "user")],
        )
        with self.assertRaisesMessage(ApiError, "backup_file_invalid"):
            validate_backup_document(self.backup_with_tracking(events=[{"kind": "created", "payload": {}, "origin": "admin"}]))

    def test_each_backup_version_tells_who_made_an_event_its_own_way(self):
        legacy = {"kind": "status_changed", "payload": {"from": "planned", "to": "completed", "source": "metadata_sync"}}
        # Versions 1 and 2 told it by the source, so a file without it gets it as migration 0068 gives stored events.
        for version in (1, 2):
            with self.subTest(version=version):
                self.assertEqual(self.restored_events({**self.backup_with_tracking(events=[legacy]), "version": version}), ["provider"])
        # Version 3 says it on each event, and a file of it that does not is not one.
        self.assertEqual(self.restored_events({**self.backup_with_tracking(events=[{**legacy, "origin": "user"}]), "version": 3}), ["user"])
        with self.assertRaisesMessage(ApiError, "backup_file_invalid"):
            validate_backup_document({**self.backup_with_tracking(events=[legacy]), "version": 3})
        # A version this importer does not know is refused, as older importers refuse 3.
        with self.assertRaisesMessage(ApiError, "backup_file_unsupported"):
            validate_backup_document({**self.backup_with_tracking(), "version": 4})

    def restored_events(self, document):
        self.import_backup(self.user, document)
        return list(TrackingEvent.objects.filter(entry__user=self.user, entry__media__title="복원할 영화").values_list("origin", flat=True))

    def test_tv_specials_created_in_the_app_survive_a_backup_round_trip(self):
        media = MediaItem.objects.create(
            media_type="tv", title="특별편이 있는 드라마", primary_provider="tmdb", primary_provider_id="specials-tv",
        )
        parent = TrackingEntry.objects.create(user=self.user, media=media, status="in_progress")
        with patch("apps.media.tv_records.get_or_refresh_structure", return_value={
            "groups": [{"id": "0", "number": 0, "title": "Specials", "item_count": 2}],
        }):
            specials = create_season_tracking(self.user, parent.pk, 0, TrackingEntryCreateIn())
        self.assertEqual(specials.season_number, 0)

        restored_user = get_user_model().objects.create_user(username="specials-restore")
        self.import_backup(restored_user, export_user_data(self.user))
        restored = TrackingEntry.objects.get(user=restored_user, season_number=0)
        self.assertEqual(restored.parent_entry.season_number, None)
        self.assertEqual(restored.season_title, specials.season_title)

    def test_restore_does_not_attach_a_provider_work_to_another_work_with_its_address(self):
        theatrical = MediaItem.objects.create(
            media_type="movie", title="두 개의 결말", primary_provider="tmdb", primary_provider_id="theatrical-cut",
        )
        self.import_backup(self.user, {
            "format": "plot-data-export",
            "version": 2,
            "media": [{
                "ref": "media-1",
                "media_type": "movie",
                "title": "두 개의 결말",
                "slug": theatrical.slug,
                "primary_provider": "tmdb",
                "primary_provider_id": "directors-cut",
                "external_ids": [{"provider": "tmdb", "provider_id": "directors-cut", "media_type": "movie"}],
            }],
            "trackings": [{"media_ref": "media-1", "status": "completed", "playthrough": 1}],
        })

        directors_cut = MediaItem.objects.get(primary_provider="tmdb", primary_provider_id="directors-cut")
        self.assertNotEqual(directors_cut.pk, theatrical.pk)
        self.assertNotEqual(directors_cut.slug, theatrical.slug)
        self.assertEqual(TrackingEntry.objects.get(user=self.user).media, directors_cut)
        self.assertFalse(theatrical.external_ids.exists())
        self.assertEqual(list(directors_cut.external_ids.values_list("provider_id", flat=True)), ["directors-cut"])

    def test_restore_finds_a_work_without_provider_id_by_its_address_only(self):
        handwritten = MediaItem.objects.create(media_type="book", title="손으로 적은 목록")
        same_title = MediaItem.objects.create(
            media_type="book", title="서점의 책", primary_provider="kakao-books", primary_provider_id="9788900000001",
        )
        self.import_backup(self.user, {
            "format": "plot-data-export",
            "version": 2,
            "media": [
                {"ref": "handwritten", "media_type": "book", "title": "손으로 적은 목록", "slug": handwritten.slug},
                {"ref": "unlisted", "media_type": "book", "title": "서점의 책", "slug": same_title.slug},
            ],
            "trackings": [
                {"media_ref": "handwritten", "status": "planned", "playthrough": 1},
                {"media_ref": "unlisted", "status": "planned", "playthrough": 1},
            ],
        })

        restored = {entry.media_id for entry in TrackingEntry.objects.filter(user=self.user)}
        self.assertIn(handwritten.pk, restored)
        self.assertNotIn(same_title.pk, restored)
        self.assertEqual(MediaItem.objects.filter(media_type="book").count(), 3)

    def test_restore_keeps_handwritten_works_apart_when_a_provider_work_has_their_address(self):
        provider_work = MediaItem.objects.create(
            media_type="book", title="같은 제목", primary_provider="kakao-books", primary_provider_id="9788900000016",
        )
        self.assertEqual(provider_work.slug, "같은-제목")
        document = {
            "format": "plot-data-export",
            "version": 2,
            "media": [
                {"ref": "first", "media_type": "book", "title": "같은 제목", "slug": "같은-제목"},
                {"ref": "second", "media_type": "book", "title": "같은 제목", "slug": "같은-제목-2"},
            ],
            "trackings": [
                {"media_ref": "first", "status": "planned", "playthrough": 1},
                {"media_ref": "second", "status": "completed", "playthrough": 1},
            ],
        }
        self.import_backup(self.user, document)

        entries = TrackingEntry.objects.filter(user=self.user).select_related("media")
        by_status = {entry.status: entry.media for entry in entries}
        self.assertEqual(len(entries), 2)
        self.assertNotEqual(by_status["planned"].pk, by_status["completed"].pk)
        self.assertNotIn(provider_work.pk, {by_status["planned"].pk, by_status["completed"].pk})
        # The second work keeps its own address; only the one a provider work holds moves.
        self.assertEqual(by_status["completed"].slug, "같은-제목-2")

        # Restoring the same file again finds the moved work instead of making another.
        self.import_backup(self.user, document)
        self.assertEqual(MediaItem.objects.filter(media_type="book").count(), 3)
        self.assertEqual(TrackingEntry.objects.filter(user=self.user).count(), 2)

    def test_backup_apply_rolls_back_preferences_media_and_tracking_after_late_failure(self):
        payload = {
            "format": "plot-data-export",
            "version": 1,
            "preferences": {"theme": "dark"},
            "media": [{
                "ref": "media-1",
                "media_type": "movie",
                "title": "Rollback Movie",
                "slug": "rollback-movie",
                "external_ids": [],
            }],
            "trackings": [{
                "media_ref": "media-1",
                "status": "planned",
                "playthrough": 1,
            }],
            "lists": [{
                "title": "Rollback List",
                "description": "",
                "items": [{"media_ref": "media-1"}],
            }],
        }
        with patch(
            "apps.media.smart_lists.MediaListItem.objects.bulk_create",
            side_effect=RuntimeError("late apply failure"),
        ):
            with self.assertRaisesMessage(RuntimeError, "late apply failure"):
                import_user_data(
                    self.user,
                    payload,
                    validate_home_sections=lambda value: value,
                    validate_avatar=lambda value: value,
                )

        self.assertEqual(get_user_preferences(self.user).theme, "system")
        self.assertFalse(MediaItem.objects.filter(title="Rollback Movie").exists())
        self.assertFalse(TrackingEntry.objects.filter(user=self.user).exists())
        self.assertFalse(MediaList.objects.filter(user=self.user, title="Rollback List").exists())
