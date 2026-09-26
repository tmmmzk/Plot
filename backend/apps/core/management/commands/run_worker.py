import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections

from apps.media.metadata import refresh_due_media_details
from apps.media.release_types import ReleaseScheduleError
from apps.media.releases import refresh_stale_release_schedules
from apps.media.summary_sync import sync_media_summaries
from apps.notifications.delivery import dispatch_due_release_notifications

logger = logging.getLogger(__name__)
# Library works whose provider details are refreshed per pass; spreads provider requests over time.
DETAIL_REFRESH_BATCH = 5


@dataclass(frozen=True)
class WorkerTask:
    """A job the worker runs on its loop. `run` returns a line to print when it did something."""

    name: str
    run: Callable[[], str]
    # None runs the task on every pass; otherwise it waits this long after its last run.
    every: timedelta | None = None
    once: bool = False


def refresh_release_schedules() -> str:
    try:
        result = refresh_stale_release_schedules()
    except ReleaseScheduleError:
        # A provider outage is expected to persist for a while; keep it out of the error log.
        logger.warning("Release schedule refresh failed", exc_info=True)
        return ""
    return f"refreshed_media={result.media_count}" if result.media_count else ""


def send_release_notifications() -> str:
    result = dispatch_due_release_notifications()
    if not (result.discovered_count or result.sent_count or result.failed_count):
        return ""
    return f"discovered={result.discovered_count} sent={result.sent_count} failed={result.failed_count}"


def refresh_media_details() -> str:
    refreshed = refresh_due_media_details(DETAIL_REFRESH_BATCH)
    return f"refreshed_media={refreshed}" if refreshed else ""


def resync_media_summaries() -> str:
    updated = sync_media_summaries()
    return f"updated={updated}" if updated else ""


TASKS = (
    WorkerTask("release schedules", refresh_release_schedules),
    WorkerTask("release notifications", send_release_notifications),
    WorkerTask("media details", refresh_media_details),
    # Brings stored summaries up to the code that just started, after the first pass's other work.
    WorkerTask("media summaries", resync_media_summaries, once=True),
)


def run_due_tasks(tasks, last_runs: dict[str, float], now: float, write: Callable[[str], None]) -> None:
    """Run every task that is due. A failing task is logged and does not stop the others.

    A repeating task waits for its next turn even after failing; a one-off task is retried on the
    next pass until it succeeds.
    """
    for task in tasks:
        last_run = last_runs.get(task.name)
        if last_run is not None and (task.once or (task.every and now - last_run < task.every.total_seconds())):
            continue
        if not task.once:
            last_runs[task.name] = now
        # A task that failed on a broken connection must not leave it for the next one.
        close_old_connections()
        try:
            line = task.run()
        except Exception:
            logger.exception("Worker task failed: %s", task.name)
            continue
        if task.once:
            last_runs[task.name] = now
        if line:
            write(f"{task.name}: {line}")


class Command(BaseCommand):
    help = "추적 중인 작품의 일정을 갱신하고 개별 알림과 하루 요약을 전송합니다."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="한 번만 처리하고 종료합니다.")
        parser.add_argument(
            "--interval",
            type=int,
            default=settings.PLOT_WORKER_POLL_SECONDS,
            help="일정과 알림 확인 간격(초)입니다.",
        )

    def handle(self, *args, **options):
        interval = max(int(options["interval"]), 15)
        last_runs: dict[str, float] = {}
        while True:
            run_due_tasks(TASKS, last_runs, time.monotonic(), self.stdout.write)
            if options["once"]:
                return
            time.sleep(interval)
