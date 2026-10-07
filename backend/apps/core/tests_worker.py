from io import StringIO
from itertools import count
from unittest.mock import Mock, patch

from django.core.management import call_command
from django.test import SimpleTestCase

from apps.core.management.commands.run_worker import (
    SummaryResync, WorkerState, WorkerTask, build_tasks, run_due_tasks,
)
from apps.media.releases import ScheduleRefreshResult
from apps.notifications.delivery import DispatchResult


class WorkerTests(SimpleTestCase):
    # No time for even one batch per pass, so only a single run's own rule can finish the summaries.
    @patch("apps.core.management.commands.run_worker.SUMMARY_RESYNC_SECONDS", 0)
    @patch("apps.core.management.commands.run_worker.sync_media_summary_batch")
    @patch("apps.core.management.commands.run_worker.refresh_due_media_details", return_value=0)
    @patch("apps.core.management.commands.run_worker.dispatch_due_release_notifications")
    @patch("apps.core.management.commands.run_worker.refresh_stale_release_schedules")
    def test_single_run_limits_schedules_but_finishes_summaries(self, refresh, dispatch, details, sync):
        refresh.return_value = ScheduleRefreshResult(refreshed=2, failed=1, deferred=3)
        dispatch.return_value = DispatchResult(sent_count=1)
        sync.side_effect = [(1, 200), (2, 400), (0, None)]
        output = StringIO()
        call_command("run_worker", once=True, stdout=output)
        refresh.assert_called_once_with(20, 120)
        dispatch.assert_called_once_with()
        self.assertEqual([call.args[0] for call in sync.call_args_list], [0, 200, 400])
        self.assertIn("media summaries: updated=3 finished", output.getvalue())
        self.assertRegex(
            output.getvalue(),
            r"release schedules: refreshed_media=2 failed=1 blocked=0 deferred=3 elapsed=\d+\.\ds",
        )
        self.assertRegex(output.getvalue(), r"release notifications: discovered=0 sent=1 failed=0 elapsed=")

    @patch("apps.core.management.commands.run_worker.close_old_connections")
    def test_media_summaries_are_resynced_a_little_each_pass_until_they_finish(self, close_connections):
        self.assertEqual(
            [task.name for task in build_tasks()],
            ["release schedules", "release notifications", "media details", "anilist characters", "media summaries"],
        )
        batches = Mock(side_effect=[(2, 200), RuntimeError("connection lost"), (1, 350), (0, None)])
        # Each reading moves six seconds, so one batch fits in the ten-second budget of a pass.
        summaries = SummaryResync(10, clock=count(0, 6).__next__)
        task = WorkerTask("media summaries", summaries, finished=lambda: summaries.finished)
        state, lines = WorkerState(), []
        with patch("apps.core.management.commands.run_worker.sync_media_summary_batch", batches):
            with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR"):
                for _ in range(5):
                    run_due_tasks([task], state, lines.append)
        # The failed batch is tried again from the same place, and the task stops once it has finished.
        self.assertEqual([call.args[0] for call in batches.call_args_list], [0, 200, 200, 350])
        self.assertEqual(
            [line.split(" elapsed=")[0] for line in lines],
            ["media summaries: updated=2", "media summaries: updated=1", "media summaries: updated=0 finished"],
        )
        self.assertIn("media summaries", state.finished)


@patch("apps.core.management.commands.run_worker.close_old_connections")
class WorkerTaskTests(SimpleTestCase):
    def test_a_failing_task_is_logged_with_its_last_success_and_the_rest_still_run(self, close_connections):
        failing = WorkerTask("failing", Mock(side_effect=["", RuntimeError("boom")]))
        quiet = WorkerTask("quiet", Mock(return_value=""))
        busy = WorkerTask("busy", Mock(return_value="done=1"))
        state, lines = WorkerState(), []
        run_due_tasks([failing, quiet, busy], state, lines.append)
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR") as logs:
            run_due_tasks([failing, quiet, busy], state, lines.append)
        self.assertRegex(logs.output[0], r"Worker task failed: failing elapsed=\d+\.\ds \(last success: 20")
        self.assertEqual(quiet.run.call_count, 2)
        self.assertEqual([line.split(" elapsed=")[0] for line in lines], ["busy: done=1", "busy: done=1"])
        # Each task starts without a connection left broken by the one before.
        self.assertEqual(close_connections.call_count, 6)

    def test_a_slow_task_is_reported_even_with_nothing_to_say_or_when_it_fails(self, close_connections):
        quick = WorkerTask("quick", Mock(return_value=""))
        slow = WorkerTask("slow", Mock(return_value=""))
        slow_failure = WorkerTask("slow failure", Mock(side_effect=RuntimeError("timed out")))
        lines = []
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR") as logs:
            run_due_tasks(
                [quick, slow, slow_failure], WorkerState(), lines.append,
                clock=iter([0, 1, 10, 45, 50, 90]).__next__,
            )
        self.assertEqual(lines, ["slow: elapsed=35.0s"])
        self.assertIn("Worker task failed: slow failure elapsed=40.0s", logs.output[0])

    def test_repeating_tasks_run_every_pass_and_finishing_tasks_until_they_finish(self, close_connections):
        every_pass = WorkerTask("every pass", Mock(return_value=""))
        finishing = WorkerTask(
            "finishing", Mock(side_effect=[RuntimeError("connection lost"), "", ""]),
            finished=Mock(side_effect=[False, True]),
        )
        state = WorkerState()
        with self.assertLogs("apps.core.management.commands.run_worker", level="ERROR"):
            run_due_tasks([every_pass, finishing], state, lambda line: None)
        for _ in range(3):
            run_due_tasks([every_pass, finishing], state, lambda line: None)
        self.assertEqual(every_pass.run.call_count, 4)
        self.assertEqual(finishing.run.call_count, 3)
