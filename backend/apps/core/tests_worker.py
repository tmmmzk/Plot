from unittest.mock import patch

from django.test import SimpleTestCase


class WorkerTests(SimpleTestCase):
    @patch("apps.core.management.commands.run_worker.dispatch_due_release_notifications")
    @patch("apps.core.management.commands.run_worker.refresh_stale_release_schedules")
    def test_schedule_failure_does_not_skip_notification_dispatch(self, refresh, dispatch):
        from io import StringIO
        from django.core.management import call_command
        from apps.media.release_types import ReleaseScheduleError
        from apps.notifications.delivery import DispatchResult

        refresh.side_effect = ReleaseScheduleError("provider unavailable")
        dispatch.return_value = DispatchResult(sent_count=1)
        with self.assertLogs("apps.core.management.commands.run_worker", level="WARNING"):
            call_command("run_worker", once=True, stdout=StringIO())
        refresh.assert_called_once_with()
        dispatch.assert_called_once_with()
