import json

from django.contrib.auth import get_user_model
from django.test import TestCase
from ninja.errors import HttpError

from apps.media.models import MediaList
from plot.test_client import CatalogClient as Client

from .data_transfer import export_user_data, import_user_data
from .home_sections import validate_home_sections
from .models import get_user_preferences


class HomeListSectionTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="home-lists")
        self.other = get_user_model().objects.create_user(username="home-lists-other")
        self.client = Client()
        self.client.force_login(self.user)
        self.weekend = MediaList.objects.create(user=self.user, title="주말에 볼 것")
        self.favorites = MediaList.objects.create(user=self.user, title="9점 이상", kind="smart")
        self.foreign = MediaList.objects.create(user=self.other, title="남의 리스트")

    def save_sections(self, sections):
        return self.client.patch(
            "/api/auth/preferences", data=json.dumps({"home_sections": sections}), content_type="application/json"
        )

    def restore(self, user, document):
        return import_user_data(
            user,
            document,
            validate_home_sections=lambda value: validate_home_sections(value, user),
            validate_avatar=lambda value: value,
        )

    def test_list_sections_sit_among_built_in_sections(self):
        sections = [
            {"key": "in_progress", "limit": 12},
            {"key": "list", "list_id": self.weekend.id, "limit": 6},
            {"key": "list", "list_id": self.favorites.id, "limit": 10},
        ]
        response = self.save_sections(sections)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["home_sections"], sections)
        self.assertEqual(get_user_preferences(self.user).home_sections, sections)

    def test_refuses_lists_the_user_cannot_show(self):
        quarter = [
            {"key": "list", "list_id": MediaList.objects.create(user=self.user, title=f"분기 {index}").id, "limit": 12}
            for index in range(12)
        ]
        cases = {
            "남의 리스트": ([{"key": "list", "list_id": self.foreign.id, "limit": 12}], 400),
            "없는 리스트": ([{"key": "list", "list_id": self.foreign.id + 100, "limit": 12}], 400),
            "같은 리스트 두 번": ([
                {"key": "list", "list_id": self.weekend.id, "limit": 12},
                {"key": "list", "list_id": self.weekend.id, "limit": 6},
            ], 400),
            "기본·리스트 섹션 합쳐 13개": ([{"key": "in_progress", "limit": 12}, *quarter], 400),
            # The request schema already needs the list.
            "리스트 없는 섹션": ([{"key": "list", "limit": 12}], 422),
        }
        for name, (sections, status) in cases.items():
            with self.subTest(name):
                self.assertEqual(self.save_sections(sections).status_code, status)
        self.assertEqual(get_user_preferences(self.user).home_sections[0]["key"], "in_progress")
        self.assertNotIn("list", {section["key"] for section in get_user_preferences(self.user).home_sections})

    def test_deleting_a_list_takes_only_its_section_off_the_home(self):
        self.save_sections([
            {"key": "list", "list_id": self.weekend.id, "limit": 6},
            {"key": "recent", "limit": 12},
            {"key": "list", "list_id": self.favorites.id, "limit": 10},
        ])

        response = self.client.delete(f"/api/media/lists/{self.weekend.id}")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(get_user_preferences(self.user).home_sections, [
            {"key": "recent", "limit": 12},
            {"key": "list", "list_id": self.favorites.id, "limit": 10},
        ])

    def test_backup_names_lists_by_backup_id_and_restores_them_to_new_ids(self):
        self.save_sections([
            {"key": "list", "list_id": self.favorites.id, "limit": 10},
            {"key": "planned", "limit": 12},
        ])
        document = export_user_data(self.user)
        self.assertEqual(document["preferences"]["home_sections"], [
            {"key": "list", "list": str(self.favorites.backup_id), "limit": 10},
            {"key": "planned", "limit": 12},
        ])

        self.restore(self.other, json.loads(json.dumps(document)))

        restored = MediaList.objects.get(user=self.other, backup_id=self.favorites.backup_id)
        self.assertNotEqual(restored.id, self.favorites.id)
        self.assertEqual(get_user_preferences(self.other).home_sections, [
            {"key": "list", "list_id": restored.id, "limit": 10},
            {"key": "planned", "limit": 12},
        ])

    def test_restore_refuses_a_section_whose_list_is_not_in_the_backup(self):
        self.save_sections([{"key": "list", "list_id": self.favorites.id, "limit": 10}])
        document = json.loads(json.dumps(export_user_data(self.user)))
        missing = {**document, "lists": [item for item in document["lists"] if item["title"] != "9점 이상"]}
        malformed = json.loads(json.dumps(document))
        malformed["preferences"]["home_sections"][0]["list"] = "주말"

        for name, broken in {"없는 리스트": missing, "형식이 틀린 참조": malformed}.items():
            with self.subTest(name), self.assertRaises(HttpError) as raised:
                self.restore(self.other, broken)
            self.assertEqual(raised.exception.status_code, 400)
        self.assertFalse(MediaList.objects.filter(user=self.other, backup_id=self.favorites.backup_id).exists())
