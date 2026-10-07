"""The worker reads the rest of the AniList characters someone opened; a list request never calls AniList."""

import re
from datetime import timedelta
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from apps.core.management.commands.run_worker import CharacterCollection
from apps.media.character_collection import CollectionResult, collect_due_characters
from apps.media.credits import set_credits, stored_credits
from apps.media.metadata import update_media_from_detail
from apps.media.models import MediaItem, TrackingEntry
from apps.media.tests_credits import orbit_characters
from apps.providers.adapters.anilist import fetch_anilist_character_pages
from apps.providers.credits import provider_credits
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderUnavailableError


def response(status, payload=None, headers=None):
    return httpx.Response(status, json=payload, headers=headers, request=httpx.Request("POST", "https://graphql.anilist.co"))


class FakeAniList:
    """Answers aliased character pages of a crew of `count`; `edges` replaces a page's characters."""

    def __init__(self, count, edges=None, answer=None):
        self.count, self.edges, self.answer = count, edges or {}, answer
        self.calls = []

    def __call__(self, provider):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def post(self, url, **kwargs):
        self.calls.append(kwargs["json"])
        if self.answer is not None:
            return self.answer(len(self.calls))
        pages = {}
        for page in (int(number) for number in re.findall(r"p(\d+): characters", kwargs["json"]["query"])):
            first = (page - 1) * 25 + 1
            size = max(0, min(25, self.count - first + 1))
            pages[f"p{page}"] = {
                "pageInfo": {"hasNextPage": first + size - 1 < self.count},
                "edges": self.edges.get(page, orbit_characters(first, size, False)["edges"]),
            }
        return response(200, {"data": {"Media": pages}})


class CollectionTestCase(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="crew-reader")
        self.client.force_login(self.user)
        ProviderConfig.objects.update_or_create(provider_key="anilist", defaults={"display_name": "AniList", "media_types": ["anime", "manga"], "capabilities": ["details", "search"], "enabled": True})
        self.sleeps = []

    def work(self, provider_id, characters=None, due=True):
        characters = characters or orbit_characters(1, 25, True)
        media = MediaItem.objects.create(
            title=f"Orbit {provider_id}", primary_provider="anilist", primary_provider_id=provider_id, media_type="anime",
            metadata=set_credits({"raw": {"characters": characters}, "detail_refreshed_at": timezone.now().isoformat()}, provider_credits("anilist", "anime", {"characters": characters})),
        )
        TrackingEntry.objects.create(user=self.user, media=media)
        if due:
            past = timezone.now() - timedelta(minutes=1)
            MediaItem.objects.filter(pk=media.pk).update(characters_requested_at=past, characters_collect_due_at=past)
        media.refresh_from_db()
        return media

    def collect(self, fake, limit=3):
        with patch("apps.providers.http_client.client", fake):
            return collect_due_characters(limit, sleep=self.sleeps.append)

    def names(self, media):
        media.refresh_from_db()
        return [item["character"]["name"] for item in stored_credits(media.metadata)["character_participations"]["items"]]

    def coverage(self, media):
        media.refresh_from_db()
        return stored_credits(media.metadata)["character_participations"]["coverage"]

    def list_page(self, media):
        result = self.client.get(f"/api/media/items/{media.pk}/credits/characters")
        self.assertEqual(result.status_code, 200, result.content)
        return result.json()


class CollectionRequestTests(CollectionTestCase):
    @patch("apps.providers.http_client.client", side_effect=AssertionError("no provider call"))
    def test_opening_a_partial_list_marks_it_once_and_never_calls_anilist(self, client):
        media = self.work("10", due=False)
        updated_at = media.updated_at
        first = self.list_page(media)
        self.assertEqual((len(first["items"]), first["next"], first["state"]), (25, None, "collecting"))
        media.refresh_from_db()
        marked = media.characters_requested_at
        self.assertIsNotNone(marked)
        self.assertEqual(media.characters_collect_due_at, marked)
        # Opening it again, or its performers, changes nothing; nor does the mark touch the work's revision.
        self.assertEqual(self.list_page(media)["state"], "collecting")
        self.client.get(f"/api/media/items/{media.pk}/credits/performers")
        media.refresh_from_db()
        self.assertEqual((media.characters_requested_at, media.updated_at), (marked, updated_at))
        whole = self.work("11", orbit_characters(1, 10, False), due=False)
        self.assertEqual(self.list_page(whole)["state"], "complete")
        whole.refresh_from_db()
        self.assertIsNone(whole.characters_requested_at)
        client.assert_not_called()

    def test_a_list_read_to_its_ceiling_is_limited_and_not_asked_for_again(self):
        media = self.work("12")
        with patch("apps.media.character_collection.MAX_REQUESTS_PER_WORK", 1):
            self.collect(FakeAniList(200))
        self.assertEqual((len(self.names(media)), self.coverage(media)), (125, "partial"))
        self.assertEqual(self.list_page(media)["state"], "limited")
        media.refresh_from_db()
        self.assertIsNone(media.characters_collect_due_at)


class CollectionWorkerTests(CollectionTestCase):
    def test_the_whole_list_is_read_from_its_first_page_in_one_request(self):
        media = self.work("20")
        fake = FakeAniList(80)
        result = self.collect(fake)
        self.assertEqual((result.collected, len(fake.calls)), (1, 1))
        request = fake.calls[0]
        self.assertEqual(re.findall(r"p(\d+): characters", request["query"]), ["1", "2", "3", "4", "5"])
        self.assertEqual(request["variables"]["perPage"], 25)
        self.assertEqual((self.names(media), self.coverage(media)), ([f"Crew {i}" for i in range(1, 81)], "complete"))
        media.refresh_from_db()
        self.assertEqual((media.characters_collect_due_at, media.characters_collect_failures), (None, 0))
        self.assertIsNotNone(media.characters_requested_at)
        page = self.list_page(media)
        self.assertEqual((len(page["items"]), page["state"]), (50, "complete"))
        self.assertEqual(page["items"][0]["performances"][0]["performer"]["name"], "Voice 1")

    def test_longer_lists_take_more_requests_a_few_seconds_apart_up_to_the_ceiling(self):
        longer, longest = self.work("21"), self.work("22")
        fake = FakeAniList(130)
        self.collect(fake, limit=1)
        self.assertEqual((len(fake.calls), len(self.names(longer)), self.coverage(longer)), (2, 130, "complete"))
        self.assertEqual(re.findall(r"p(\d+): characters", fake.calls[1]["query"]), ["6", "7", "8", "9", "10"])
        self.assertEqual(self.sleeps, [3.0])
        fake = FakeAniList(900)
        self.collect(fake, limit=1)
        self.assertEqual((len(fake.calls), len(self.names(longest)), self.coverage(longest)), (4, 500, "partial"))

    def test_characters_are_joined_only_by_id(self):
        media = self.work("23")
        guard = {"role": "BACKGROUND", "node": {"name": {"full": "Harbor Guard"}}, "voiceActors": []}
        # Page 2 repeats Crew 25 by its ID and has another guard of the same name.
        fake = FakeAniList(30, edges={
            1: orbit_characters(1, 24, False)["edges"] + [guard],
            2: orbit_characters(25, 6, False)["edges"] + [guard],
        })
        self.collect(fake)
        names = self.names(media)
        self.assertEqual((names.count("Harbor Guard"), len(names)), (2, 32))
        self.assertEqual(len(set(names) - {"Harbor Guard"}), 30)

    def test_a_failed_read_keeps_the_stored_list_and_waits_longer_each_time(self):
        media = self.work("24")
        before = self.names(media)
        broken = FakeAniList(80, answer=lambda call: response(200, {"data": None, "errors": [{"message": "Internal Server Error"}]}))
        for failures, hours in ((1, 1), (2, 2)):
            MediaItem.objects.filter(pk=media.pk).update(characters_collect_due_at=timezone.now() - timedelta(minutes=1))
            started = timezone.now()
            self.assertEqual(self.collect(broken).failed, 1)
            media.refresh_from_db()
            self.assertEqual((self.names(media), self.coverage(media), media.characters_collect_failures), (before, "partial", failures))
            self.assertAlmostEqual((media.characters_collect_due_at - started).total_seconds(), hours * 3600, delta=60)
        # A missing page is not the end of the list either.
        MediaItem.objects.filter(pk=media.pk).update(characters_collect_due_at=timezone.now() - timedelta(minutes=1))
        partial = FakeAniList(80, answer=lambda call: response(200, {"data": {"Media": {"p1": orbit_characters(1, 25, False)}}}))
        self.assertEqual(self.collect(partial).failed, 1)
        self.assertEqual(self.coverage(media), "partial")

    def test_a_429_or_403_stops_the_pass(self):
        first, second = self.work("25"), self.work("26")
        reset = timezone.now().timestamp() + 40
        throttled = FakeAniList(80, answer=lambda call: response(429, {"errors": [{"message": "Too Many Requests.", "status": 429}]}, {"X-RateLimit-Reset": str(int(reset))}))
        result = self.collect(throttled)
        self.assertEqual((len(throttled.calls), result.failed), (1, 0))
        self.assertAlmostEqual(result.throttled_until, reset, delta=1)
        first.refresh_from_db()
        # The mark stays as it was, to be read once AniList allows it.
        self.assertEqual(first.characters_collect_failures, 0)
        self.assertLess(first.characters_collect_due_at, timezone.now())
        refused = FakeAniList(80, answer=lambda call: response(403, None))
        self.assertEqual(self.collect(refused).failed, 1)
        self.assertEqual(len(refused.calls), 1)
        second.refresh_from_db()
        self.assertIsNotNone(second.characters_collect_due_at)

    def test_a_refresh_while_reading_is_not_overwritten(self):
        media = self.work("27")
        pages = FakeAniList(80)

        def refresh_meanwhile(call):
            MediaItem.objects.filter(pk=media.pk).update(updated_at=timezone.now() + timedelta(seconds=5))
            return pages.post("", json=fake.calls[-1])

        fake = FakeAniList(80, answer=refresh_meanwhile)
        self.assertEqual(self.collect(fake).deferred, 1)
        self.assertEqual((len(self.names(media)), self.coverage(media)), (25, "partial"))
        media.refresh_from_db()
        self.assertIsNotNone(media.characters_collect_due_at)

    def test_a_refresh_queues_a_list_someone_wanted_again(self):
        wanted, unwanted = self.work("28"), self.work("29", due=False)
        self.collect(FakeAniList(80))
        self.assertEqual(self.coverage(wanted), "complete")
        for media in (wanted, unwanted):
            media.refresh_from_db()
            update_media_from_detail(media, {"characters": orbit_characters(1, 25, True)})
            media.refresh_from_db()
        self.assertEqual((len(self.names(wanted)), self.coverage(wanted)), (25, "partial"))
        self.assertIsNotNone(wanted.characters_collect_due_at)
        self.assertIsNone(unwanted.characters_collect_due_at)
        self.assertEqual(self.list_page(wanted)["state"], "collecting")

    def test_a_disabled_provider_leaves_the_marks(self):
        media = self.work("30")
        ProviderConfig.objects.filter(provider_key="anilist").update(enabled=False)
        fake = FakeAniList(80)
        self.assertEqual(self.collect(fake), CollectionResult())
        self.assertEqual(fake.calls, [])
        media.refresh_from_db()
        self.assertIsNotNone(media.characters_collect_due_at)

    def test_the_worker_task_waits_as_long_as_anilist_asks(self):
        now = [1000.0]
        task = CharacterCollection(clock=lambda: now[0])
        with patch("apps.core.management.commands.run_worker.collect_due_characters", return_value=CollectionResult(throttled_until=1060.0)) as collect:
            self.assertIn("throttled", task())
            now[0] = 1030.0
            self.assertEqual(task(), "")
            now[0] = 1061.0
            task()
        self.assertEqual(collect.call_count, 2)


class CharacterPagesAdapterTests(SimpleTestCase):
    def test_a_page_missing_from_the_answer_fails_the_request(self):
        provider = ProviderConfig(provider_key="anilist", settings={})
        fake = FakeAniList(80, answer=lambda call: response(200, {"data": {"Media": {"p1": orbit_characters(1, 25, True), "p2": None}}}))
        with patch("apps.providers.http_client.client", fake), self.assertRaises(ProviderUnavailableError):
            fetch_anilist_character_pages(provider, "5", "anime", 1, 2)
