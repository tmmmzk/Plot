"""Which saved release events the calendar screen and feed read, and how an event is named wherever it shows."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db.models import F, Q

from apps.core.messages import DEFAULT_LANGUAGE, MESSAGES, message

from .models import ReleaseEvent
from .release_dates import release_day

# A game's platforms named in full up to this many; more are summed up. The frontend's releaseName matches.
PLATFORMS_SHOWN = 3


def release_name(event: ReleaseEvent, language: str = DEFAULT_LANGUAGE) -> str:
    """A release's name, as the calendar screen writes it: TMDB's kind of release or else its work's kind, with the
    country it is dated for or the platforms a game comes out on. One saved before these fields keeps its old name."""
    if event.label:
        return event.label
    known = MESSAGES[DEFAULT_LANGUAGE]
    if event.release_type:
        name = message(language, f"release.type.{event.release_type}")
    elif f"release.byMediaType.{event.media.media_type}" in known:
        name = message(language, f"release.byMediaType.{event.media.media_type}")
    else:
        name = message(language, "release.descriptor.release")
    if f"release.country.{event.region}" in known:
        name = message(language, "release.withCountry", country=message(language, f"release.country.{event.region}"), release=name)
    if event.platforms:
        platforms = ", ".join(event.platforms[:PLATFORMS_SHOWN])
        key = "release.withMorePlatforms" if len(event.platforms) > PLATFORMS_SHOWN else "release.withPlatforms"
        name = message(language, key, release=name, platforms=platforms)
    return name


def release_descriptor(batch: list[ReleaseEvent], *, language: str = DEFAULT_LANGUAGE, compact: bool = False) -> str:
    """A batch's name next to its work's title, as the calendar screen writes it: its episodes as a range when they
    run on, each listed when they skip."""
    event = batch[0]
    if event.kind != ReleaseEvent.Kind.EPISODE:
        return release_name(event, language)
    numbers = batch_episode_numbers(batch)
    if not numbers:
        return event.label or message(language, "release.descriptor.episode")
    if compact:
        if event.season_number is None:
            return f"EP {episode_numbers_label(numbers, language, code=str)}"
        episodes = episode_numbers_label(numbers, language, code=lambda number: f"E{number:02d}")
        if event.season_number == 0:
            return message(language, "release.descriptor.specialCode", episodes=episodes)
        return f"S{event.season_number:02d}{episodes}"
    numbers_label = episode_numbers_label(numbers, language)
    several = len(numbers) > 1
    if event.season_number is None:
        key = "release.descriptor.episodes" if several else "release.descriptor.episodeNumber"
        return message(language, key, numbers=numbers_label)
    if event.season_number == 0:
        key = "release.descriptor.specialEpisodes" if several else "release.descriptor.specialEpisode"
        return message(language, key, numbers=numbers_label)
    key = "release.descriptor.seasonEpisodes" if several else "release.descriptor.seasonEpisode"
    return message(language, key, season=event.season_number, numbers=numbers_label)


def episode_numbers_label(numbers: list[int], language: str = DEFAULT_LANGUAGE, code=None) -> str:
    """Episode numbers as a range when they run on, otherwise listed; the frontend's episodeNumbersLabel matches.
    Episode codes ("E01–E03") keep the en dash in every language, as the codes themselves are English."""
    format = code or str
    if len(numbers) > 1 and all(number == previous + 1 for previous, number in zip(numbers, numbers[1:])):
        first, last = format(numbers[0]), format(numbers[-1])
        return f"{first}–{last}" if code else message(language, "release.descriptor.numberRange", first=first, last=last)
    return ", ".join(format(number) for number in numbers)


def release_batch_key(event: ReleaseEvent) -> tuple:
    """What an event shares with the others released with it: episodes of one season of a work out at the same
    moment, or on the same day for date-only ones, are one batch. Any other event stands alone."""
    if event.kind != ReleaseEvent.Kind.EPISODE:
        return ("event", event.id)
    return ("episodes", event.media_id, event.source, event.season_number, event.precision, release_day(event) or event.airs_at)


def release_batches(events) -> list[list[ReleaseEvent]]:
    """Events gathered by batch, each batch where its first event stood and in the order its events came."""
    batches: dict[tuple, list[ReleaseEvent]] = {}
    for event in events:
        batches.setdefault(release_batch_key(event), []).append(event)
    return list(batches.values())


def batch_episode_numbers(batch: list[ReleaseEvent]) -> list[int]:
    return sorted(event.episode_number for event in batch if event.episode_number is not None)


def events_for_range(entries, start: date, end: date, zone: ZoneInfo) -> list[ReleaseEvent]:
    if not entries:
        return []
    # Candidates reach a couple of days past the range, since a timed row may fall inside it in any IANA zone.
    start_padding = min(2, (start - date.min).days)
    end_padding = min(2, (date.max - end).days)
    first_day = start - timedelta(days=start_padding)
    last_day = end + timedelta(days=end_padding)
    candidates = ReleaseEvent.objects.filter(
        Q(precision=ReleaseEvent.Precision.DATE, release_date__gte=first_day, release_date__lt=last_day)
        | Q(
            precision=ReleaseEvent.Precision.DATETIME,
            airs_at__gte=datetime.combine(first_day, time.min, UTC),
            airs_at__lt=datetime.combine(last_day, time.min, UTC),
        ),
        media_id__in=entries,
    ).select_related("media").defer("media__metadata").order_by(
        "airs_at",
        "media__title",
        F("season_number").asc(nulls_first=True),
        F("episode_number").asc(nulls_first=True),
        "id",
    )
    return [event for event in candidates if start <= (release_day(event) or event.airs_at.astimezone(zone).date()) < end]
