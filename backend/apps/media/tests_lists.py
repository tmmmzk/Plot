import io
import json
import shutil
import tempfile
from pathlib import Path

from PIL import Image
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from plot.test_client import CatalogClient as Client

from apps.providers.models import ProviderConfig

from .models import MediaItem, MediaList, MediaListItem, TrackingEntry


def image_upload(name="cover.png"):
    output = io.BytesIO()
    Image.new("RGB", (600, 900), (43, 61, 82)).save(output, format="PNG")
    return SimpleUploadedFile(name, output.getvalue(), content_type="image/png")


class MediaListApiTests(TestCase):
    def setUp(self):
        self.image_root = tempfile.mkdtemp(prefix="plot-list-test-")
        self.settings_override = override_settings(PLOT_IMAGE_ROOT=self.image_root)
        self.settings_override.enable()
        self.user = get_user_model().objects.create_user(username="list-user", password="test-password")
        self.other_user = get_user_model().objects.create_user(username="other-list-user", password="test-password")
        self.client.force_login(self.user)
        ProviderConfig.objects.update_or_create(
            provider_key="tmdb",
            defaults={"display_name": "TMDB", "enabled": True, "media_types": ["movie", "tv"]},
        )
        self.entries = []
        for index, title in enumerate(("First", "Second", "Third"), start=1):
            media = MediaItem.objects.create(
                media_type="movie",
                title=title,
                primary_provider="tmdb",
                primary_provider_id=str(index),
                poster_url=f"https://image.tmdb.org/t/p/w780/{index}.jpg",
            )
            self.entries.append(TrackingEntry.objects.create(user=self.user, media=media))

    def tearDown(self):
        self.settings_override.disable()
        shutil.rmtree(self.image_root, ignore_errors=True)

    def create_list(self, title="주말 영화"):
        return self.client.post(
            "/api/media/lists",
            data=json.dumps({"title": title, "description": "같이 볼 것"}),
            content_type="application/json",
        )

    def test_create_asks_for_metadata_only(self):
        response = self.create_list("  주말 영화  ")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["title"], "주말 영화")
        self.assertEqual(payload["description"], "같이 볼 것")
        self.assertEqual(payload["items"], [])
        self.assertFalse(payload["has_custom_cover"])

    def test_add_and_save_library_media(self):
        list_id = self.create_list().json()["id"]
        first = self.client.post(f"/api/media/lists/{list_id}/items/{self.entries[1].media_id}")
        second = self.client.post(f"/api/media/lists/{list_id}/items/{self.entries[0].media_id}")
        self.client.post(f"/api/media/lists/{list_id}/items/{self.entries[2].media_id}")

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        payload = second.json()
        self.assertEqual([item["id"] for item in payload["items"]], [self.entries[1].media_id, self.entries[0].media_id])
        self.assertEqual(payload["cover_url"], payload["items"][0]["images"]["poster"]["url"])

        first_id, second_id, third_id = (entry.media_id for entry in self.entries[:3])
        saved = self.save_items(list_id, [first_id, second_id], base=[second_id, first_id, third_id])

        self.assertEqual(saved.status_code, 200, saved.content)
        self.assertEqual([item["id"] for item in saved.json()["items"]], [first_id, second_id])
        self.assertTrue(TrackingEntry.objects.filter(id=self.entries[2].id).exists())

    def save_items(self, list_id, media_ids, base):
        return self.client.put(
            f"/api/media/lists/{list_id}/items",
            data=json.dumps({"media_ids": media_ids, "base_media_ids": base}),
            content_type="application/json",
        )

    def stored_ids(self, list_id):
        return list(MediaListItem.objects.filter(media_list_id=list_id).order_by("position").values_list("media_id", flat=True))

    def test_save_from_a_list_that_has_changed_since_is_refused_and_keeps_it(self):
        list_id = self.create_list().json()["id"]
        first_id, second_id, third_id = (entry.media_id for entry in self.entries[:3])
        self.client.post(f"/api/media/lists/{list_id}/items/{first_id}")
        self.client.post(f"/api/media/lists/{list_id}/items/{second_id}")
        # Put in elsewhere after the editor read the list
        self.client.post(f"/api/media/lists/{list_id}/items/{third_id}")

        added_since = self.save_items(list_id, [second_id], base=[first_id, second_id])
        self.assertEqual(added_since.status_code, 409)
        self.assertEqual(added_since.json()["code"], "list_items_changed")
        self.assertEqual(self.stored_ids(list_id), [first_id, second_id, third_id])

        # The same works, moved elsewhere
        self.save_items(list_id, [third_id, first_id, second_id], base=[first_id, second_id, third_id])
        moved_since = self.save_items(list_id, [first_id, second_id, third_id], base=[first_id, second_id, third_id])
        self.assertEqual(moved_since.status_code, 409)
        self.assertEqual(self.stored_ids(list_id), [third_id, first_id, second_id])

    def test_save_with_a_work_the_list_does_not_hold_is_refused(self):
        list_id = self.create_list().json()["id"]
        first_id, second_id = (entry.media_id for entry in self.entries[:2])
        self.client.post(f"/api/media/lists/{list_id}/items/{first_id}")

        response = self.save_items(list_id, [first_id, second_id], base=[first_id])

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "invalid_request")
        self.assertEqual(self.stored_ids(list_id), [first_id])

    def test_memberships_find_lists_by_library_or_catalog_identity(self):
        included_id = self.create_list("담긴 리스트").json()["id"]
        self.create_list("빈 리스트")
        self.client.post(f"/api/media/lists/{included_id}/items/{self.entries[0].media_id}")

        by_library = self.client.get(
            "/api/media/lists/memberships",
            {"media_id": self.entries[0].media_id},
        )
        by_catalog = self.client.get(
            "/api/media/lists/memberships",
            {
                "provider_key": "tmdb",
                "provider_id": "1",
                "media_type": "movie",
            },
        )

        self.assertEqual(by_library.status_code, 200)
        self.assertEqual(by_library.json(), [included_id])
        self.assertEqual(by_catalog.json(), [included_id])
        self.assertEqual(self.client.get("/api/media/lists/memberships").json(), [])

    def test_a_work_is_taken_out_by_library_or_catalog_identity(self):
        list_id = self.create_list().json()["id"]
        for entry in self.entries:
            self.client.post(f"/api/media/lists/{list_id}/items/{entry.media_id}")
        first, second, third = (entry.media_id for entry in self.entries)

        by_library = self.client.delete(f"/api/media/lists/{list_id}/items?media_id={second}")
        self.assertEqual(by_library.status_code, 200, by_library.content)
        self.assertEqual([item["id"] for item in by_library.json()["items"]], [first, third])

        # Added back after the gap it left, it goes to the end.
        readded = self.client.post(f"/api/media/lists/{list_id}/items/{second}")
        self.assertEqual([item["id"] for item in readded.json()["items"]], [first, third, second])

        by_catalog = self.client.delete(
            f"/api/media/lists/{list_id}/items?provider_key=tmdb&provider_id=1&media_type=movie"
        )
        self.assertEqual([item["id"] for item in by_catalog.json()["items"]], [third, second])

        again = self.client.delete(f"/api/media/lists/{list_id}/items?media_id={first}")
        self.assertEqual(again.status_code, 200)
        self.assertEqual([item["id"] for item in again.json()["items"]], [third, second])
        self.assertEqual(self.client.delete(f"/api/media/lists/{list_id}/items").status_code, 400)

    def test_a_work_is_taken_out_only_of_the_users_own_manual_list(self):
        smart = MediaList.objects.create(user=self.user, title="조건 리스트", kind=MediaList.Kind.SMART)
        other = MediaList.objects.create(user=self.other_user, title="남의 리스트")
        MediaListItem.objects.create(media_list=other, media_id=self.entries[0].media_id, position=0)

        smart_response = self.client.delete(f"/api/media/lists/{smart.id}/items?media_id={self.entries[0].media_id}")
        other_response = self.client.delete(f"/api/media/lists/{other.id}/items?media_id={self.entries[0].media_id}")

        self.assertEqual(smart_response.status_code, 400)
        self.assertEqual(other_response.status_code, 404)
        self.assertTrue(MediaListItem.objects.filter(media_list=other).exists())

    def test_catalog_result_can_be_added_without_library_tracking(self):
        list_id = self.create_list().json()["id"]
        response = self.client.post(
            f"/api/media/lists/{list_id}/items",
            data=json.dumps({
                "source": {"provider": "tmdb", "id": "999", "url": "https://www.themoviedb.org/movie/999"},
                "media_type": "movie",
                "title": "Only in this list",
                "release_year": 2026,
                "images": {"poster": {"url": "https://image.tmdb.org/t/p/w780/list-only.jpg"}},
            }),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        item = response.json()["items"][0]
        self.assertNotIn("entry_id", item)
        self.assertEqual(item["title"], "Only in this list")
        media = MediaItem.objects.get(primary_provider_id="999")
        self.assertFalse(TrackingEntry.objects.filter(user=self.user, media=media).exists())
        self.assertTrue(MediaListItem.objects.filter(media=media).exists())

    def save_details(self, list_id, title="주말 영화", description="같이 볼 것", **fields):
        return self.client.post(f"/api/media/lists/{list_id}/details", data={"title": title, "description": description, **fields})

    def cover_files(self, list_id):
        return list(Path(self.image_root).glob(f"permanent/users/*/lists/{list_id}/cover-*"))

    def test_custom_cover_can_be_uploaded_and_reset_to_automatic(self):
        list_id = self.create_list().json()["id"]
        self.client.post(f"/api/media/lists/{list_id}/items/{self.entries[0].media_id}")
        upload = self.save_details(list_id, cover="replace", file=image_upload(), focus_x="0.25", focus_y="0.75")

        self.assertEqual(upload.status_code, 200)
        payload = upload.json()
        self.assertTrue(payload["has_custom_cover"])
        self.assertEqual(payload["cover_focus_x"], 0.25)
        self.assertEqual(payload["cover_focus_y"], 0.75)
        self.assertIn(f"/images/lists/{list_id}/cover/", payload["cover_url"])
        cover_response = self.client.get(payload["cover_url"])
        self.assertEqual(cover_response.status_code, 200)
        with Image.open(io.BytesIO(b"".join(cover_response.streaming_content))) as cover:
            self.assertLess(cover.width, cover.height)

        adjusted = self.save_details(list_id, cover="focus", focus_x="0.8", focus_y="0.2")
        self.assertEqual(adjusted.status_code, 200)
        self.assertEqual((adjusted.json()["cover_focus_x"], adjusted.json()["cover_focus_y"]), (0.8, 0.2))
        self.assertEqual(adjusted.json()["cover_url"], payload["cover_url"])

        reset = self.save_details(list_id, cover="remove")
        self.assertEqual(reset.status_code, 200)
        self.assertFalse(reset.json()["has_custom_cover"])
        self.assertEqual(reset.json()["cover_focus_x"], 0.5)
        self.assertEqual(reset.json()["cover_focus_y"], 0.5)
        self.assertEqual(reset.json()["cover_url"], reset.json()["items"][0]["images"]["poster"]["url"])

    def test_details_and_cover_are_saved_together(self):
        list_id = self.create_list().json()["id"]

        response = self.save_details(list_id, title="  밤 영화 ", description=" 새 설명 ", cover="replace", file=image_upload(), focus_x="0.3", focus_y="0.6")

        self.assertEqual(response.status_code, 200, response.content)
        stored = MediaList.objects.get(pk=list_id)
        self.assertEqual((stored.title, stored.description), ("밤 영화", "새 설명"))
        self.assertTrue(stored.cover_revision)
        self.assertEqual((stored.cover_focus_x, stored.cover_focus_y), (0.3, 0.6))

    def test_details_alone_keep_the_cover(self):
        list_id = self.create_list().json()["id"]
        self.save_details(list_id, cover="replace", file=image_upload(), focus_x="0.3", focus_y="0.6")
        revision = MediaList.objects.get(pk=list_id).cover_revision

        response = self.save_details(list_id, title="이름만")

        self.assertEqual(response.status_code, 200, response.content)
        stored = MediaList.objects.get(pk=list_id)
        self.assertEqual((stored.title, stored.cover_revision, stored.cover_focus_x), ("이름만", revision, 0.3))

    def test_refused_save_changes_nothing(self):
        list_id = self.create_list().json()["id"]
        refusals = [
            ({"title": "  "}, "list_title_required"),
            ({"title": "x" * 161}, "invalid_request"),
            ({"title": "새 이름", "cover": "replace", "file": image_upload(), "focus_x": "2", "focus_y": "0.5"}, "invalid_request"),
            ({"title": "새 이름", "cover": "replace", "file": SimpleUploadedFile("cover.png", b"not an image", content_type="image/png"), "focus_x": "0.5", "focus_y": "0.5"}, None),
            ({"title": "새 이름", "cover": "replace"}, "invalid_request"),
            ({"title": "새 이름", "cover": "keep", "file": image_upload()}, "invalid_request"),
            ({"title": "새 이름", "cover": "paint"}, "invalid_request"),
        ]
        for fields, code in refusals:
            with self.subTest(fields={key: value for key, value in fields.items() if key != "file"}):
                response = self.save_details(list_id, **fields)
                self.assertEqual(response.status_code, 400, response.content)
                if code:
                    self.assertEqual(response.json()["code"], code)
                stored = MediaList.objects.get(pk=list_id)
                self.assertEqual((stored.title, stored.cover_revision), ("주말 영화", ""))
                self.assertEqual(self.cover_files(list_id), [])

    def test_text_that_cannot_be_stored_is_refused_before_the_cover_is_written(self):
        list_id = self.create_list().json()["id"]

        response = self.save_details(list_id, title="새\x00이름", cover="replace", file=image_upload(), focus_x="0.5", focus_y="0.5")

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(MediaList.objects.get(pk=list_id).title, "주말 영화")
        self.assertEqual(self.cover_files(list_id), [])

    def test_form_line_breaks_are_stored_as_in_a_created_list(self):
        list_id = self.create_list().json()["id"]

        response = self.save_details(list_id, description="첫 줄\r\n" + "가" * 9_994)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(MediaList.objects.get(pk=list_id).description, "첫 줄\n" + "가" * 9_994)

    def test_moving_a_cover_that_is_gone_changes_nothing(self):
        list_id = self.create_list().json()["id"]

        response = self.save_details(list_id, title="새 이름", cover="focus", focus_x="0.2", focus_y="0.2")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(MediaList.objects.get(pk=list_id).title, "주말 영화")

    def test_details_of_another_users_list_are_not_saved(self):
        other = MediaList.objects.create(user=self.other_user, title="남의 리스트")

        response = self.save_details(other.id, title="바꿈")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(MediaList.objects.get(pk=other.id).title, "남의 리스트")

    def test_sharing_is_read_only_revocable_and_rotates_links(self):
        list_id = self.create_list().json()["id"]
        self.assertEqual(self.client.get(f"/api/media/lists/{list_id}").json()["share_path"], "")
        self.client.post(f"/api/media/lists/{list_id}/items/{self.entries[0].media_id}")
        self.client.post(
            f"/api/media/items/{self.entries[0].media_id}/artwork",
            data={"poster": "replace", "poster_file": image_upload("poster.png")},
        )
        anonymous = Client()
        self.assertEqual(anonymous.post(f"/api/media/lists/{list_id}/share").status_code, 401)
        foreign = Client()
        foreign.force_login(self.other_user)
        self.assertEqual(foreign.post(f"/api/media/lists/{list_id}/share").status_code, 404)
        shared = self.client.post(f"/api/media/lists/{list_id}/share").json()
        token = shared["share_path"].rsplit("/", 1)[1]
        public_url = f"/api/shared-lists/{token}"
        response = anonymous.get(public_url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-store")
        payload = response.json()
        self.assertEqual(set(payload), {"title", "description", "shared_by", "items"})
        self.assertEqual(payload["shared_by"], self.user.username)
        self.assertEqual(set(payload["items"][0]), {"title", "release_year", "media_type", "classification", "images"})
        poster = anonymous.get(payload["items"][0]["images"]["poster"]["url"])
        self.assertEqual(poster.status_code, 200)
        self.assertEqual(poster["Cache-Control"], "no-store")
        self.assertTrue(b"".join(poster.streaming_content))
        self.assertEqual(anonymous.get(f"/images/shared-lists/{token}/{self.entries[1].media_id}").status_code, 404)
        self.assertEqual(anonymous.post(public_url).status_code, 405)
        self.assertEqual(self.client.post(f"/api/media/lists/{list_id}/share").json()["share_path"], shared["share_path"])
        self.client.delete(f"/api/media/lists/{list_id}/share")
        self.assertEqual(anonymous.get(public_url).status_code, 404)
        self.assertEqual(anonymous.get(payload["items"][0]["images"]["poster"]["url"]).status_code, 404)
        renewed = self.client.post(f"/api/media/lists/{list_id}/share").json()
        self.assertNotEqual(renewed["share_path"], shared["share_path"])

    def test_lists_are_private(self):
        own_id = self.create_list("내 리스트").json()["id"]
        other_list = MediaList.objects.create(user=self.other_user, title="남의 리스트")
        MediaListItem.objects.create(media_list=other_list, media=self.entries[0].media, position=0)

        listing = self.client.get("/api/media/lists")
        foreign_detail = self.client.get(f"/api/media/lists/{other_list.id}")
        deletion = self.client.delete(f"/api/media/lists/{own_id}")

        self.assertEqual([item["title"] for item in listing.json()], ["내 리스트"])
        self.assertEqual(foreign_detail.status_code, 404)
        self.assertEqual(deletion.status_code, 200)

    def test_list_index_uses_a_batched_summary_projection(self):
        for index, entry in enumerate(self.entries):
            media_list = MediaList.objects.create(user=self.user, title=f"List {index}")
            MediaListItem.objects.create(media_list=media_list, media=entry.media, position=0)

        with self.assertNumQueries(5):
            response = self.client.get("/api/media/lists")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(len(payload), 3)
        self.assertTrue(all(item["item_count"] == 1 for item in payload))
        self.assertTrue(all("items" not in item for item in payload))


class MediaListAuthenticationTests(TestCase):
    def test_authentication_is_required(self):
        self.assertEqual(Client().get("/api/media/lists").status_code, 401)
