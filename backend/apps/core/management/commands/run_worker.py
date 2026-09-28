import logging
import time
from collections.abc import Callable
from dataclasses import dataclass

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections

from apps.media.metadata import refresh_due_media_details
from apps.media.releases import refresh_stale_release_schedules
from apps.media.summary_sync import sync_media_summaries
from apps.notifications.delivery import dispatch_due_release_notifications

logger = logging.getLogger(__name__)
# Library works whose provider details are refreshed per pass; spreads provider requests over time.
DETAIL_REFRESH_BATCH = 5
# Works whose schedules are refreshed per pass, and the seconds after which no new provider request
# group starts, so a long refresh leaves room for the notification task after it.
SCHEDULE_REFRESH_BATCH = 20
SCHEDULE_REFRESH_SECONDS = 120


@dataclass(frozen=True)
class WorkerTask:
    """A job the worker runs on its loop. `run` returns a line to print when it did something."""

    name: str
    run: Callable[[], str]
    # Runs on every pass unless set; a one-off task runs until it succeeds once.
    once: bool = False


def refresh_release_schedules() -> str:
    # Provider failures are logged as warnings inside; an outage is expected to persist for a while.
    started = time.monotonic()
    result = refresh_stale_release_schedules(SCHEDULE_REFRESH_BATCH, SCHEDULE_REFRESH_SECONDS)
    if not (result.refreshed or result.failed or result.blocked or result.deferred):
        return ""
    return (
        f"refreshed_media={result.refreshed} failed={result.failed} blocked={result.blocked} "
        f"deferred={result.deferred} elapsed={time.monotonic() - started:.1f}s"
    )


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


def run_due_tasks(tasks, done: set[str], write: Callable[[str], None]) -> None:
    """Run every task that is due. A failing task is logged and does not stop the others.

    A one-off task is added to `done` only when it succeeds, so a failed one is retried next pass.
    """
    for task in tasks:
        if task.name in done:
            continue
        # A task that failed on a broken connection must not leave it for the next one.
        close_old_connections()
        try:
            line = task.run()
        except Exception:
            logger.exception("Worker task failed: %s", task.name)
            continue
        if task.once:
            done.add(task.name)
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
        done: set[str] = set()
        while True:
            run_due_tasks(TASKS, done, self.stdout.write)
            if options["once"]:
                return
            time.sleep(interval)
