from django.contrib.auth import get_user_model
from django.test import TestCase

from .models import EpisodeWatch, MediaItem, TrackingEntry


class TrackingDeletionTests(TestCase):
    def test_deleting_either_tv_record_reports_the_entire_cascade(self):
        user = get_user_model().objects.create_user(username="delete-test")
        self.client.force_login(user)
        media = MediaItem.objects.create(media_type="tv", title="TV")
        other = TrackingEntry.objects.create(user=user, media=media, playthrough=1)
        for delete_season in (False, True):
            with self.subTest(delete_season=delete_season):
                parent = TrackingEntry.objects.create(user=user, media=media, playthrough=2)
                season = TrackingEntry.objects.create(user=user, media=media, parent_entry=parent, season_number=1)
                watch = EpisodeWatch.objects.create(entry=season, episode_number=1, watched_at_unknown=True)
                ids = {parent.id, season.id}
                response = self.client.delete(f"/api/media/trackings/{season.id if delete_season else parent.id}")
                self.assertEqual(response.status_code, 200)
                self.assertEqual([record["id"] for record in response.json()["trackings"]], [other.id])
                self.assertFalse(TrackingEntry.objects.filter(id__in=ids).exists())
                self.assertFalse(EpisodeWatch.objects.filter(id=watch.id).exists())
                self.assertTrue(TrackingEntry.objects.filter(id=other.id).exists())
