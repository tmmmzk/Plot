"""Exercise editing one record through the API: values it accepts, refuses or adjusts, and the history it leaves."""

import json
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone
from plot.test_client import CatalogClient as Client

from .models import MediaItem, TrackingEntry, TrackingEvent, latest_day_on_earth
from .test_support import MediaApiTestCase


class TrackingEditApiTests(MediaApiTestCase):
    def test_a_score_that_is_not_a_number_is_refused(self):
        self.assertEqual(self.patch_entry({"score": float("nan")}).status_code, 400)

    def test_progress_is_held_to_the_total_sent_with_it(self):
        response = self.patch_entry({"progress": {"total": 10, "value": 50}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.record(response)["progress"]["value"], 10)

        # Progress sent with a larger total is held to that total, not the one it replaces.
        response = self.patch_entry({"progress": {"total": 20, "value": 15}})
        self.assertEqual(response.status_code, 200)
        progress = self.record(response)["progress"]
        self.assertEqual((progress["value"], progress["total"]), (15, 20))

    def test_completing_fills_progress_to_the_total(self):
        response = self.patch_entry({"status": "completed", "progress": {"total": 24, "value": 5}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.record(response)["progress"]["value"], 24)

    def test_dates_out_of_order_or_half_given_are_refused(self):
        response = self.patch_entry({"dates": {"started": {"date": "2025-02-02"}, "finished": {"date": "2025-01-01"}}})
        self.assertEqual(response.status_code, 400)
        for invalid in ({}, {"date": "2025-01-01", "unknown": True}):
            with self.subTest(date=invalid):
                self.assertEqual(self.patch_entry({"dates": {"started": invalid}}).status_code, 400)

    def test_a_finish_not_yet_come_anywhere_on_earth_is_refused(self):
        ahead = (timezone.localdate() + timedelta(days=3)).isoformat()
        self.assertEqual(self.patch_entry({"dates": {"finished": {"date": ahead}}}).status_code, 400)
        # Today is not, wherever the browser's today is.
        response = self.patch_entry({"dates": {"started": None, "finished": {"date": latest_day_on_earth().isoformat()}}})
        self.assertEqual(response.status_code, 200, response.content)

    def test_null_is_refused_for_fields_that_cannot_be_empty(self):
        for payload in ({"progress": None}, {"progress": {"value": None}}, {"dates": None}, {"notes": None}):
            with self.subTest(payload=payload):
                self.assertEqual(self.patch_entry(payload).status_code, 400)

    def test_unknown_dates_are_kept_until_cleared(self):
        response = self.patch_entry({
            "status": "completed",
            "dates": {"started": {"unknown": True}, "finished": {"unknown": True}},
        })
        self.assertEqual(response.status_code, 200)
        unknown = {"date": None, "unknown": True}
        # Completing would fill a finish date; an unknown one stays unknown.
        self.assertEqual(self.record(response)["dates"], {"started": unknown, "finished": unknown})
        cleared = self.patch_entry({"dates": {"finished": None}})
        self.assertEqual(self.record(cleared)["dates"], {"started": unknown, "finished": None})

    def test_huge_progress_is_capped_instead_of_failing(self):
        response = self.patch_entry({"progress": {"value": 1e27}})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.record(response)["progress"]["value"], 10_000_000)

    def test_game_playtime_accepts_one_decimal_place(self):
        game = MediaItem.objects.create(media_type="game", title="A Game")
        entry = TrackingEntry.objects.create(user=self.user, media=game, status="in_progress", progress=0)
        response = self.patch_entry({"progress": {"value": 12.5}}, entry)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.record(response)["progress"]["value"], 12.5)
        entry.refresh_from_db()
        self.assertEqual(str(entry.progress), "12.5")

    def test_editing_without_repeats_keeps_the_stored_value_and_logs_no_change(self):
        # The edit form leaves repeats out; its read-only field shows the playthrough, which may differ.
        TrackingEntry.objects.filter(pk=self.entry.pk).update(repeats=3)
        response = self.patch_entry({"score": 8.5, "status": "in_progress", "progress": {"value": 12}, "notes": ""})
        self.assertEqual(response.status_code, 200, response.content)
        self.entry.refresh_from_db()
        self.assertEqual((self.entry.repeats, self.entry.playthrough), (3, 1))
        kinds = set(TrackingEvent.objects.filter(entry=self.entry).values_list("kind", flat=True))
        self.assertIn("score_changed", kinds)
        self.assertNotIn("repeats_changed", kinds)

    def test_unsafe_request_requires_csrf(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        response = client.patch(
            f"/api/media/trackings/{self.entry.id}",
            data=json.dumps({"progress": {"value": 2}}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)


class ProgressStepApiTests(MediaApiTestCase):
    def step(self, delta):
        return self.post_json(f"/api/media/trackings/{self.entry.id}/progress", {"delta": delta})

    def test_a_step_moves_progress_by_one_and_logs_what_it_applied(self):
        incremented = self.step(1)
        self.assertEqual(incremented.status_code, 200)
        self.assertEqual(self.record(incremented)["progress"]["value"], 13)
        event = TrackingEvent.objects.get(entry=self.entry, kind="progress_changed")
        self.assertEqual(event.payload["source"], "progress_adjustment")
        self.assertEqual(event.payload["requested_delta"], 1)
        self.assertEqual(event.payload["applied_delta"], 1)

        decremented = self.step(-1)
        self.assertEqual(decremented.status_code, 200)
        self.assertEqual(self.record(decremented)["progress"]["value"], 12)
        self.assertEqual(TrackingEvent.objects.filter(entry=self.entry, kind="progress_changed").count(), 2)

    def test_steps_other_than_one_are_refused(self):
        self.assertEqual(self.step(2).status_code, 400)

    def test_a_step_below_zero_stays_at_zero_and_logs_nothing(self):
        self.entry.progress = 0
        self.entry.save(update_fields=["progress"])
        event_count = TrackingEvent.objects.filter(entry=self.entry).count()
        bounded = self.step(-1)
        self.assertEqual(bounded.status_code, 200)
        self.assertEqual(self.record(bounded)["progress"]["value"], 0)
        self.assertEqual(TrackingEvent.objects.filter(entry=self.entry).count(), event_count)


class PlaythroughApiTests(MediaApiTestCase):
    def test_new_playthroughs_are_numbered_by_the_server(self):
        path = f"/api/media/trackings/{self.entry.id}/playthroughs"
        second = self.post_json(path, {"status": "planned", "repeats": 2, "playthrough": 99})
        third = self.post_json(path, {"status": "planned", "repeats": 2, "playthrough": 99})
        self.assertEqual(second.status_code, 200)
        self.assertEqual(third.status_code, 200)
        self.assertEqual(self.record(second)["scope"]["playthrough"], 2)
        self.assertEqual(self.record(third)["scope"]["playthrough"], 3)
        self.assertNotIn("repeats", self.record(second))
        self.assertEqual(list(TrackingEntry.objects.filter(pk__in=[second.json()["entry_id"], third.json()["entry_id"]]).values_list("repeats", flat=True)), [1, 1])

        response = self.client.get(f"/api/media/items/{self.media.id}/trackings")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["scope"]["playthrough"] for item in response.json()], [1, 2, 3])

    def test_a_work_shows_its_last_given_score_while_a_rewatch_has_none(self):
        TrackingEntry.objects.filter(pk=self.entry.pk).update(score=8)
        second = self.post_json(f"/api/media/trackings/{self.entry.id}/playthroughs", {"status": "in_progress"})
        self.assertEqual(second.status_code, 200)
        records = second.json()["trackings"]
        self.assertEqual([(record["score"], record["last_score"]) for record in records], [(8.0, 8.0), (None, 8.0)])
        library = self.client.get(f"/api/media/library?media_id={self.media.id}").json()
        self.assertEqual([row["last_score"] for row in library], [8.0, 8.0])

        # Scoring the rewatch makes its score the work's; the first keeps its own.
        rescored = self.patch_entry({"score": 6}, entry=TrackingEntry.objects.get(pk=second.json()["entry_id"]))
        self.assertEqual([(record["score"], record["last_score"]) for record in rescored.json()["trackings"]], [(8.0, 6.0), (6.0, 6.0)])

    def test_two_records_of_a_work_cannot_share_a_playthrough(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            TrackingEntry.objects.create(user=self.user, media=self.media, playthrough=1)

    def test_another_users_records_of_the_same_work_are_not_listed(self):
        TrackingEntry.objects.create(user=self.other_user, media=self.media, progress=99)
        response = self.client.get(f"/api/media/items/{self.media.id}/trackings")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["id"] for item in response.json()], [self.entry.id])
