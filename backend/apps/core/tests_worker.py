from datetime import timedelta
from io import StringIO
from unittest.mock import Mock, patch

from django.core.management import call_command
from django.test import SimpleTestCase

from apps.core.management.commands.run_worker import TASKS, WorkerTask, run_due_tasks
from apps.media.release_types import ReleaseScheduleError
from apps.notifications.delivery import DispatchResult


class WorkerTests(SimpleTestCase):
    @patch("apps.core.management.commands.run_worker.sync_media_summaries", return_value=0)
    @patch("apps.core.management.commands.run_worker.refresh_due_media_details", return_value=0)
    @patch("apps.core.management.commands.run_worker.dispatch_due_release_notifications")
    @patch("apps.core.management.commands.run_worker.refresh_stale_release_schedules")
    def test_schedule_failure_does_not_skip_notification_dispatch(self, refresh, dispatch, details, sync):
        refresh.side_effect = ReleaseScheduleError("provider unavailable")
        dispatch.return_value = DispatchResult(sent_count=1)
        output = StringIO()
        with self.assertLogs("apps.core.management.commands.run_worker", level="WARNING") as logs:
            call_command("run_worker", once=True, stdout=output)
        # A provider outage is a warning, not a worker error.
        self.assertEqual([record.levelname for record in logs.records], ["WARNING"])
        refresh.assert_called_once_with()
        dispatch.assert_called_once_with()
        sync.assert_called_once_with()
        self.assertIn("release notifications: discovered=0 sent=1 failed=0", output.getvalue())

    @patch("apps.core.management.commands.run_worker.close_old_connections")
    @patch("apps.core.management.commands.run_worker.sync_media_summaries", return_value=3)
    def test_media_summaries_are_resynced_once_after_the_other_tasks(self, sync, close_connections):
        self.assertEqual([task.name for task in TASKS], ["release schedules", "release notifications", "media details", "media summaries"])
        summaries = TASKS[-1]
        self.assertTrue(summaries.once)
        lines = []
        run_due_tasks([summaries], {}, 0, lines.append)
        self.assertEqual(lines, ["media summaries: updated=3"])


@patch("apps.core.management.commands.run_worker.close_old_connections")
class WorkerTaskTests(SimpleTestCase):
    def test_a_failing_task_is_logged_and_the_rest_still_run(self, close_connections):
        failing = WorkerTask("failing", Mock(side_effect=RuntimeError("boom")))
        quiet = WorkerTask("quiet", Mock(return_value=""))
        busy = WorkerTask("busy", Mock(return_value="done=1"))
        lines = []
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR") as logs:
            run_due_tasks([failing, quiet, busy], {}, 0, lines.append)
        self.assertIn("Worker task failed: failing", logs.output[0])
        quiet.run.assert_called_once_with()
        self.assertEqual(lines, ["busy: done=1"])
        # Each task starts without a connection left broken by the one before.
        self.assertEqual(close_connections.call_count, 3)

    def test_tasks_run_on_their_own_schedule(self, close_connections):
        every_pass = WorkerTask("every pass", Mock(return_value=""))
        hourly = WorkerTask("hourly", Mock(return_value=""), every=timedelta(hours=1))
        once = WorkerTask("once", Mock(return_value=""), once=True)
        last_runs = {}
        for now in (0, 60, 3600):
            run_due_tasks([every_pass, hourly, once], last_runs, now, lambda line: None)
        self.assertEqual(every_pass.run.call_count, 3)
        self.assertEqual(hourly.run.call_count, 2)
        once.run.assert_called_once_with()

    def test_a_failed_run_waits_for_the_next_turn(self, close_connections):
        hourly = WorkerTask("hourly", Mock(side_effect=RuntimeError("boom")), every=timedelta(hours=1))
        last_runs = {}
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR"):
            run_due_tasks([hourly], last_runs, 0, lambda line: None)
        run_due_tasks([hourly], last_runs, 60, lambda line: None)
        hourly.run.assert_called_once_with()

    def test_a_one_off_task_is_retried_until_it_succeeds(self, close_connections):
        once = WorkerTask("once", Mock(side_effect=[RuntimeError("connection lost"), "", ""]), once=True)
        last_runs = {}
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR"):
            run_due_tasks([once], last_runs, 0, lambda line: None)
        run_due_tasks([once], last_runs, 60, lambda line: None)
        run_due_tasks([once], last_runs, 120, lambda line: None)
        self.assertEqual(once.run.call_count, 2)
