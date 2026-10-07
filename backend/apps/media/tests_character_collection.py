"""A partial AniList character list is read whole, once, when someone first opens it."""

import re
from datetime import timedelta
from unittest.mock import patch

import httpx
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from apps.media.character_collection import LOCK_NAMESPACE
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

    def pages(self, query):
        result = {}
        for page in (int(number) for number in re.findall(r"p(\d+): characters", query)):
            first = (page - 1) * 25 + 1
            size = max(0, min(25, self.count - first + 1))
            result[f"p{page}"] = {
                "pageInfo": {"hasNextPage": first + size - 1 < self.count},
                "edges": self.edges.get(page, orbit_characters(first, size, False)["edges"]),
            }
        return result

    def post(self, url, **kwargs):
        self.calls.append(kwargs["json"])
        if self.answer is not None:
            return self.answer(kwargs["json"])
        return response(200, {"data": {"Media": self.pages(kwargs["json"]["query"])}})


class ReadTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user(username="crew-reader")
        self.client.force_login(self.user)
        ProviderConfig.objects.update_or_create(provider_key="anilist", defaults={"display_name": "AniList", "media_types": ["anime", "manga"], "capabilities": ["details", "search"], "enabled": True})

    def work(self, provider_id, characters=None):
        characters = characters or orbit_characters(1, 25, True)
        media = MediaItem.objects.create(
            title=f"Orbit {provider_id}", primary_provider="anilist", primary_provider_id=provider_id, media_type="anime",
            metadata=set_credits({"raw": {"characters": characters}, "detail_refreshed_at": timezone.now().isoformat()}, provider_credits("anilist", "anime", {"characters": characters})),
        )
        TrackingEntry.objects.create(user=self.user, media=media)
        return media

    def open(self, media, fake, collection="characters", **params):
        with patch("apps.providers.http_client.client", fake):
            result = self.client.get(f"/api/media/items/{media.pk}/credits/{collection}", params)
        self.assertEqual(result.status_code, 200, result.content)
        return result.json()

    def names(self, media):
        media.refresh_from_db()
        return [item["character"]["name"] for item in stored_credits(media.metadata)["character_participations"]["items"]]

    def coverage(self, media):
        media.refresh_from_db()
        return stored_credits(media.metadata)["character_participations"]["coverage"]


class WholeListTests(ReadTestCase):
    def test_the_first_opening_reads_every_page_from_the_first_in_one_request(self):
        media = self.work("20")
        fake = FakeAniList(80)
        page = self.open(media, fake)
        self.assertEqual((len(page["items"]), page["state"]), (50, "complete"))
        self.assertEqual(page["items"][0]["performances"][0]["performer"]["name"], "Voice 1")
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual(re.findall(r"p(\d+): characters", fake.calls[0]["query"]), ["1", "2", "3", "4", "5"])
        self.assertEqual(fake.calls[0]["variables"]["perPage"], 25)
        self.assertEqual((self.names(media), self.coverage(media)), ([f"Crew {i}" for i in range(1, 81)], "complete"))
        # Later pages, searches, other readers and the performers only read what is stored.
        rest = self.open(media, fake, cursor=page["next"])
        self.assertEqual((len(rest["items"]), rest["next"]), (30, None))
        self.assertEqual([item["character"]["name"] for item in self.open(media, fake, query="Crew 79")["items"]], ["Crew 79"])
        self.open(media, fake, collection="performers")
        other = get_user_model().objects.create_user(username="other-crew-reader")
        TrackingEntry.objects.create(user=other, media=media)
        self.client.force_login(other)
        self.assertEqual(self.open(media, fake)["state"], "complete")
        self.assertEqual(len(fake.calls), 1)

    def test_whole_lists_and_other_providers_never_call_anilist(self):
        whole = self.work("21", orbit_characters(1, 10, False))
        fake = FakeAniList(10)
        self.assertEqual(self.open(whole, fake)["state"], "complete")
        self.assertEqual(fake.calls, [])

    def test_longer_lists_take_more_requests_up_to_the_ceiling(self):
        longer, longest = self.work("22"), self.work("23")
        fake = FakeAniList(130)
        self.open(longer, fake)
        self.assertEqual((len(fake.calls), len(self.names(longer)), self.coverage(longer)), (2, 130, "complete"))
        self.assertEqual(re.findall(r"p(\d+): characters", fake.calls[1]["query"]), ["6", "7", "8", "9", "10"])
        fake = FakeAniList(900)
        page = self.open(longest, fake)
        self.assertEqual((len(fake.calls), len(self.names(longest)), self.coverage(longest)), (4, 500, "partial"))
        # Read to its ceiling, the list is limited, and opening it again does not read it again.
        self.assertEqual(page["state"], "limited")
        self.assertEqual(self.open(longest, fake)["state"], "limited")
        self.assertEqual(len(fake.calls), 4)

    def test_characters_are_joined_only_by_id(self):
        media = self.work("24")
        guard = {"role": "BACKGROUND", "node": {"name": {"full": "Harbor Guard"}}, "voiceActors": []}
        # Page 2 repeats Crew 25 by its ID and has another guard of the same name.
        fake = FakeAniList(30, edges={
            1: orbit_characters(1, 24, False)["edges"] + [guard],
            2: orbit_characters(25, 6, False)["edges"] + [guard],
        })
        self.open(media, fake)
        names = self.names(media)
        self.assertEqual((names.count("Harbor Guard"), len(names)), (2, 32))
        self.assertEqual(len(set(names) - {"Harbor Guard"}), 30)

    def test_a_refresh_puts_back_the_first_page_and_the_next_opening_reads_the_rest_again(self):
        media = self.work("25")
        fake = FakeAniList(80)
        self.open(media, fake)
        media.refresh_from_db()
        update_media_from_detail(media, {"characters": orbit_characters(1, 25, True)})
        self.assertEqual(self.coverage(media), "partial")
        self.assertEqual(self.open(media, fake)["state"], "complete")
        self.assertEqual(len(fake.calls), 2)


class FailedReadTests(ReadTestCase):
    def test_a_failed_read_keeps_the_stored_list_and_waits_longer_each_time(self):
        media = self.work("30")
        before = self.names(media)
        broken = FakeAniList(80, answer=lambda request: response(200, {"data": None, "errors": [{"message": "Internal Server Error"}]}))
        for failures, hours in ((1, 1), (2, 2)):
            started = timezone.now()
            page = self.open(media, broken)
            self.assertEqual((len(page["items"]), page["state"]), (25, "limited"))
            media.refresh_from_db()
            self.assertEqual((self.names(media), self.coverage(media), media.characters_read_failures), (before, "partial", failures))
            self.assertAlmostEqual((media.characters_retry_at - started).total_seconds(), hours * 3600, delta=60)
            # Opening it again before then does not ask AniList.
            calls = len(broken.calls)
            self.open(media, broken)
            self.assertEqual(len(broken.calls), calls)
            MediaItem.objects.filter(pk=media.pk).update(characters_retry_at=timezone.now() - timedelta(seconds=1))
        # A missing page is not the end of the list either; a later success clears the wait.
        missing = FakeAniList(80, answer=lambda request: response(200, {"data": {"Media": {"p1": orbit_characters(1, 25, False)}}}))
        self.open(media, missing)
        self.assertEqual(self.coverage(media), "partial")
        MediaItem.objects.filter(pk=media.pk).update(characters_retry_at=None)
        self.open(media, FakeAniList(80))
        media.refresh_from_db()
        self.assertEqual((self.coverage(media), media.characters_read_failures, media.characters_retry_at), ("complete", 0, None))

    def test_a_429_stops_every_reader_until_anilist_allows_it(self):
        first, second = self.work("31"), self.work("32")
        reset = timezone.now().timestamp() + 40
        throttled = FakeAniList(80, answer=lambda request: response(429, {"errors": [{"message": "Too Many Requests.", "status": 429}]}, {"X-RateLimit-Reset": str(int(reset))}))
        self.assertEqual(self.open(first, throttled)["state"], "limited")
        self.open(second, throttled)
        self.assertEqual(len(throttled.calls), 1)
        first.refresh_from_db()
        # Being asked to wait is not the work's failure.
        self.assertEqual((first.characters_read_failures, first.characters_retry_at), (0, None))
        with patch("apps.media.character_collection.timezone.now", return_value=timezone.now() + timedelta(seconds=41)):
            self.open(second, FakeAniList(80))
        self.assertEqual(self.coverage(second), "complete")

    def test_a_refusal_or_an_outage_closes_anilist_to_every_reader_for_a_while(self):
        media, other = self.work("33"), self.work("34")
        outage = {"data": None, "errors": [{"message": "The AniList API has been temporarily disabled due to severe stability issues.", "status": 403}]}
        refused = FakeAniList(80, answer=lambda request: response(403, outage))
        self.assertEqual(self.open(media, refused)["state"], "limited")
        self.open(other, refused)
        self.assertEqual(len(refused.calls), 1)
        media.refresh_from_db()
        self.assertEqual((media.characters_read_failures, media.characters_retry_at), (0, None))
        with patch("apps.media.character_collection.timezone.now", return_value=timezone.now() + timedelta(minutes=11)):
            self.open(other, FakeAniList(80))
        self.assertEqual(self.coverage(other), "complete")

    def test_a_switched_off_provider_reads_nothing(self):
        media = self.work("38")
        ProviderConfig.objects.filter(provider_key="anilist").update(enabled=False)
        fake = FakeAniList(80)
        self.open(media, fake)
        self.assertEqual(fake.calls, [])

    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    def test_reading_counts_toward_the_search_limit_but_the_list_still_answers(self):
        first, second = self.work("35"), self.work("36")
        fake = FakeAniList(80)
        with patch("apps.media.rate_limits.timezone.now", return_value=timezone.now().replace(second=30)):
            self.open(first, fake)
            page = self.open(second, fake)
        self.assertEqual((len(fake.calls), len(page["items"]), page["state"]), (1, 25, "limited"))

    def test_a_refresh_while_reading_is_kept(self):
        media = self.work("37")
        pages = FakeAniList(80)

        def refresh_meanwhile(request):
            MediaItem.objects.filter(pk=media.pk).update(updated_at=timezone.now() + timedelta(seconds=5))
            return pages.post("", json=request)

        page = self.open(media, FakeAniList(80, answer=refresh_meanwhile))
        self.assertEqual((len(page["items"]), page["state"]), (25, "limited"))
        self.assertEqual(self.coverage(media), "partial")


class ConcurrentReadTests(ReadTestCase):
    @override_settings(PLOT_SEARCH_REQUESTS_PER_MINUTE=1)
    def test_a_list_being_read_by_another_request_answers_from_what_is_stored(self):
        media = self.work("40")
        fake = FakeAniList(80)
        # Another request holds the work's lock; an advisory lock needs no committed row.
        other = connection.copy()
        with patch("apps.media.rate_limits.timezone.now", return_value=timezone.now().replace(second=30)):
            try:
                with other.cursor() as db:
                    db.execute("BEGIN")
                    db.execute("SELECT pg_advisory_xact_lock(%s, %s)", [LOCK_NAMESPACE, media.pk])
                    page = self.open(media, fake)
                    db.execute("ROLLBACK")
            finally:
                other.close()
            self.assertEqual((len(page["items"]), page["state"]), (25, "collecting"))
            self.assertEqual(fake.calls, [])
            # Waiting on another reader did not use up the one read this minute allows.
            self.assertEqual(self.open(media, fake)["state"], "complete")


class CharacterPagesAdapterTests(SimpleTestCase):
    def test_a_far_reset_waits_no_longer_than_ten_minutes(self):
        from apps.providers.adapters.anilist import _retry_at
        now = timezone.now().timestamp()
        far = response(429, None, {"X-RateLimit-Reset": str(int(now + 86_400))})
        self.assertAlmostEqual(_retry_at(far), now + 600, delta=2)
        self.assertAlmostEqual(_retry_at(response(429, None, {"Retry-After": "30"})), now + 30, delta=2)
        self.assertAlmostEqual(_retry_at(response(429, None)), now + 60, delta=2)

    def test_a_page_missing_from_the_answer_fails_the_request(self):
        provider = ProviderConfig(provider_key="anilist", settings={})
        fake = FakeAniList(80, answer=lambda request: response(200, {"data": {"Media": {"p1": orbit_characters(1, 25, True), "p2": None}}}))
        with patch("apps.providers.http_client.client", fake), self.assertRaises(ProviderUnavailableError):
            fetch_anilist_character_pages(provider, "5", "anime", 1, 2)
