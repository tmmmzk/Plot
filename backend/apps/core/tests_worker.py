from io import StringIO
from unittest.mock import Mock, patch

from django.core.management import call_command
from django.test import SimpleTestCase

from apps.core.management.commands.run_worker import TASKS, WorkerTask, run_due_tasks
from apps.media.releases import ScheduleRefreshResult
from apps.notifications.delivery import DispatchResult


class WorkerTests(SimpleTestCase):
    @patch("apps.core.management.commands.run_worker.sync_media_summaries", return_value=0)
    @patch("apps.core.management.commands.run_worker.refresh_due_media_details", return_value=0)
    @patch("apps.core.management.commands.run_worker.dispatch_due_release_notifications")
    @patch("apps.core.management.commands.run_worker.refresh_stale_release_schedules")
    def test_schedule_refresh_is_limited_and_reports_what_it_did(self, refresh, dispatch, details, sync):
        refresh.return_value = ScheduleRefreshResult(refreshed=2, failed=1, deferred=3)
        dispatch.return_value = DispatchResult(sent_count=1)
        output = StringIO()
        call_command("run_worker", once=True, stdout=output)
        refresh.assert_called_once_with(20, 120)
        dispatch.assert_called_once_with()
        sync.assert_called_once_with()
        self.assertRegex(
            output.getvalue(),
            r"release schedules: refreshed_media=2 failed=1 blocked=0 deferred=3 elapsed=\d+\.\ds",
        )
        self.assertIn("release notifications: discovered=0 sent=1 failed=0", output.getvalue())

    @patch("apps.core.management.commands.run_worker.close_old_connections")
    @patch("apps.core.management.commands.run_worker.sync_media_summaries", return_value=3)
    def test_media_summaries_are_resynced_once_after_the_other_tasks(self, sync, close_connections):
        self.assertEqual([task.name for task in TASKS], ["release schedules", "release notifications", "media details", "media summaries"])
        summaries = TASKS[-1]
        self.assertTrue(summaries.once)
        lines = []
        run_due_tasks([summaries], set(), lines.append)
        self.assertEqual(lines, ["media summaries: updated=3"])


@patch("apps.core.management.commands.run_worker.close_old_connections")
class WorkerTaskTests(SimpleTestCase):
    def test_a_failing_task_is_logged_and_the_rest_still_run(self, close_connections):
        failing = WorkerTask("failing", Mock(side_effect=RuntimeError("boom")))
        quiet = WorkerTask("quiet", Mock(return_value=""))
        busy = WorkerTask("busy", Mock(return_value="done=1"))
        lines = []
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR") as logs:
            run_due_tasks([failing, quiet, busy], set(), lines.append)
        self.assertIn("Worker task failed: failing", logs.output[0])
        quiet.run.assert_called_once_with()
        self.assertEqual(lines, ["busy: done=1"])
        # Each task starts without a connection left broken by the one before.
        self.assertEqual(close_connections.call_count, 3)

    def test_repeating_tasks_run_every_pass_and_one_off_tasks_until_they_succeed(self, close_connections):
        every_pass = WorkerTask("every pass", Mock(return_value=""))
        once = WorkerTask("once", Mock(side_effect=[RuntimeError("connection lost"), "", ""]), once=True)
        done = set()
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR"):
            run_due_tasks([every_pass, once], done, lambda line: None)
        for _ in range(2):
            run_due_tasks([every_pass, once], done, lambda line: None)
        self.assertEqual(every_pass.run.call_count, 3)
        self.assertEqual(once.run.call_count, 2)
