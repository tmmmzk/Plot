import logging
import math
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from django.utils import timezone

from apps.media.character_collection import collect_due_characters
from apps.media.metadata import refresh_due_media_details
from apps.media.releases import refresh_stale_release_schedules
from apps.media.summary_sync import sync_media_summary_batch
from apps.notifications.delivery import dispatch_due_release_notifications

logger = logging.getLogger(__name__)
# Library works whose provider details are refreshed per pass; spreads provider requests over time.
DETAIL_REFRESH_BATCH = 5
# Works whose schedules are refreshed per pass, and the seconds after which no new provider request
# group starts, so a long refresh leaves room for the notification task after it.
SCHEDULE_REFRESH_BATCH = 20
SCHEDULE_REFRESH_SECONDS = 120
# Works whose AniList characters are read per pass, each in a few requests a few seconds apart.
CHARACTER_COLLECTION_BATCH = 3
# Seconds of summary batches per pass after a start; the next batch waits for the next pass.
SUMMARY_RESYNC_SECONDS = 10
# A task that prints nothing still gets a line when it takes this long.
SLOW_TASK_SECONDS = 30


@dataclass(frozen=True)
class WorkerTask:
    """A job the worker runs on its loop. `run` returns a line to print when it did something."""

    name: str
    run: Callable[[], str]
    # Runs on every pass unless set; then it stops after a successful pass that reports it has finished.
    finished: Callable[[], bool] | None = None


@dataclass
class WorkerState:
    finished: set[str] = field(default_factory=set)
    last_success: dict[str, datetime] = field(default_factory=dict)


def refresh_release_schedules() -> str:
    # Provider failures are logged as warnings inside; an outage is expected to persist for a while.
    result = refresh_stale_release_schedules(SCHEDULE_REFRESH_BATCH, SCHEDULE_REFRESH_SECONDS)
    if not (result.refreshed or result.failed or result.blocked or result.deferred):
        return ""
    return (
        f"refreshed_media={result.refreshed} failed={result.failed} blocked={result.blocked} "
        f"deferred={result.deferred}"
    )


def send_release_notifications() -> str:
    result = dispatch_due_release_notifications()
    if not (result.discovered_count or result.sent_count or result.failed_count):
        return ""
    return f"discovered={result.discovered_count} sent={result.sent_count} failed={result.failed_count}"


def refresh_media_details() -> str:
    refreshed = refresh_due_media_details(DETAIL_REFRESH_BATCH)
    return f"refreshed_media={refreshed}" if refreshed else ""


class CharacterCollection:
    """Reads the rest of the AniList characters someone asked for, and waits as long as AniList asks."""

    def __init__(self, clock: Callable[[], float] = time.time):
        self.clock = clock
        self.throttled_until = 0.0

    def __call__(self) -> str:
        if self.clock() < self.throttled_until:
            return ""
        result = collect_due_characters(CHARACTER_COLLECTION_BATCH)
        if result.throttled_until is not None:
            self.throttled_until = result.throttled_until
        if not (result.collected or result.failed or result.deferred or result.throttled_until):
            return ""
        line = f"collected={result.collected} failed={result.failed} deferred={result.deferred}"
        return line + (" throttled" if result.throttled_until else "")


class SummaryResync:
    """Brings stored summaries up to the code that just started, a few batches per pass.

    The position lives only in memory, so a restarted worker starts over, which is the point. A batch
    that fails leaves the position where it was.
    """

    def __init__(self, time_budget: float = SUMMARY_RESYNC_SECONDS, clock: Callable[[], float] = time.monotonic):
        self.time_budget = time_budget
        self.clock = clock
        self.after_id = 0
        self.finished = False

    def __call__(self) -> str:
        started = self.clock()
        updated = 0
        while not self.finished and self.clock() - started < self.time_budget:
            changed, last_id = sync_media_summary_batch(self.after_id)
            if last_id is None:
                self.finished = True
            else:
                updated += changed
                self.after_id = last_id
        if not (updated or self.finished):
            return ""
        return f"updated={updated}" + (" finished" if self.finished else "")


def build_tasks(summary_budget: float = SUMMARY_RESYNC_SECONDS) -> tuple[WorkerTask, ...]:
    summaries = SummaryResync(summary_budget)
    return (
        WorkerTask("release schedules", refresh_release_schedules),
        WorkerTask("release notifications", send_release_notifications),
        WorkerTask("media details", refresh_media_details),
        WorkerTask("anilist characters", CharacterCollection()),
        # After the other work of each pass, so it cannot hold up a notification check.
        WorkerTask("media summaries", summaries, finished=lambda: summaries.finished),
    )


def run_due_tasks(
    tasks, state: WorkerState, write: Callable[[str], None], clock: Callable[[], float] = time.monotonic,
) -> None:
    """Run every task that is due. A failing task is logged and does not stop the others.

    A printed line ends with how long the task took, and a slow task gets one even with nothing to
    report. A failure is logged with how long it took and the task's last success since the worker started.
    """
    for task in tasks:
        if task.name in state.finished:
            continue
        # A task that failed on a broken connection must not leave it for the next one.
        close_old_connections()
        started = clock()
        try:
            line = task.run()
        except Exception:
            last_success = state.last_success.get(task.name)
            logger.exception(
                "Worker task failed: %s elapsed=%.1fs (last success: %s)",
                task.name, clock() - started, last_success.isoformat() if last_success else "none since start",
            )
            continue
        elapsed = clock() - started
        state.last_success[task.name] = timezone.now()
        if task.finished is not None and task.finished():
            state.finished.add(task.name)
        if line or elapsed >= SLOW_TASK_SECONDS:
            write(f"{task.name}: {line + ' ' if line else ''}elapsed={elapsed:.1f}s")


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
        # A single pass has no later pass to continue in, so it finishes the summaries in one go.
        tasks = build_tasks(math.inf if options["once"] else SUMMARY_RESYNC_SECONDS)
        state = WorkerState()
        while True:
            run_due_tasks(tasks, state, self.stdout.write)
            if options["once"]:
                return
            time.sleep(interval)
