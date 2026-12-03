"""Words the server writes for places outside Plot's screens: notifications and the calendar feed.

Everything a screen shows is worded by the frontend dictionary; only text that leaves Plot as it is sent is worded
here, in the language of the user it goes to. Each language has every key, and a key not yet translated keeps the
Korean text. `{name}` takes a value, and `{name:이}` puts the josa its last sound takes after it, as the frontend's
`{name:이}` places do.
"""

import re

from .korean import josa

MESSAGES: dict[str, dict[str, str]] = {
    "ko": {
        # A release announced ahead of time. `descriptor` names the episodes or the kind of release.
        "notification.episode.title": "🔔 방영 예정 알림 - {title}",
        "notification.episode.body": "**{title}**의 {descriptor:이} {schedule} 방영될 예정이에요.",
        "notification.release.title": "🔔 공개 예정 알림 - {title}",
        "notification.release.body": "**{title}**의 {descriptor} 일정은 {schedule} 예정되어 있어요.",
        # When it is out, as the announcement's `schedule`: a day, or a day and a time.
        "notification.schedule.today": "오늘",
        "notification.schedule.tomorrow": "내일",
        "notification.schedule.date": "{month}월 {day}일",
        "notification.schedule.atTime": "{day} {time}에",
        "notification.schedule.onDay": "{day}에",
        # The day's schedule in one message, one line a release.
        "notification.digest.title": "🔔 일정 요약 - {date}",
        "notification.digest.more": "그 외 {count}개 일정",
        "notification.test.title": "Plot 알림 테스트",
        "notification.test.body": "이 메시지가 보이면 알림이 정상적으로 연결되었습니다.",
        # Why a notification was not sent, kept with the channel and the delivery.
        "notification.failure.connectionInvalid": "알림 연결 정보가 올바르지 않습니다",
        "notification.failure.sendFailed": "알림을 전송하지 못했습니다",
        "notification.failure.discordRejected": "Discord가 알림 전송을 거부했습니다",
        "notification.failure.slackRejected": "Slack이 알림 전송을 거부했습니다",
        "notification.failure.ntfyRejected": "ntfy가 알림 전송을 거부했습니다",
        "notification.failure.connectionUnreadable": "알림 연결 정보를 불러오지 못했습니다",
        "notification.failure.providerRejected": "알림 제공자가 전송을 거부했습니다",
        # A release's name next to its work's title, in notifications and the calendar feed.
        "release.descriptor.release": "공개",
        "release.descriptor.episode": "에피소드",
        "release.descriptor.episodeNumber": "에피소드 {numbers}",
        "release.descriptor.episodes": "에피소드 {numbers}",
        "release.descriptor.seasonEpisode": "시즌 {season} 에피소드 {numbers}",
        "release.descriptor.seasonEpisodes": "시즌 {season} 에피소드 {numbers}",
        "release.descriptor.specialEpisode": "스페셜 에피소드 {numbers}",
        "release.descriptor.specialEpisodes": "스페셜 에피소드 {numbers}",
        # Episodes that run on. The codes of the short form keep "E01–E03" in every language.
        "release.descriptor.numberRange": "{first}~{last}",
        # The calendar feed's short form, after "S01E02" for a season's episodes.
        "release.descriptor.specialCode": "스페셜 {episodes}",
        # A release's own name: TMDB's kind of release, or else the work's kind; with the country it is dated
        # for, or the platforms a game comes out on.
        "release.type.premiere": "프리미어",
        "release.type.limited": "제한 상영",
        "release.type.theatrical": "극장 개봉",
        "release.type.digital": "디지털 공개",
        "release.type.physical": "패키지 출시",
        "release.type.tv": "TV 공개",
        "release.byMediaType.movie": "개봉",
        "release.byMediaType.tv": "공개",
        "release.byMediaType.anime": "방영 시작",
        "release.byMediaType.manga": "출간",
        "release.byMediaType.game": "출시",
        "release.byMediaType.book": "출간",
        "release.country.KR": "한국",
        "release.country.US": "미국",
        "release.country.JP": "일본",
        "release.withCountry": "{country} {release}",
        "release.withPlatforms": "{release}({platforms})",
        "release.withMorePlatforms": "{release}({platforms} 외)",
        "calendar.name": "Plot 작품 일정",
        "calendar.provider": "제공자: {source}",
    },
    "en": {
        "notification.episode.title": "🔔 Airing soon - {title}",
        # The descriptor names one episode or several, so the sentence has no verb to agree with it.
        "notification.episode.body": "**{title}**: {descriptor}, airing {schedule}.",
        "notification.release.title": "🔔 Upcoming release - {title}",
        "notification.release.body": "**{title}** ({descriptor}) is scheduled to come out {schedule}.",
        "notification.schedule.today": "today",
        "notification.schedule.tomorrow": "tomorrow",
        "notification.schedule.date": "on {month}/{day}",
        "notification.schedule.atTime": "{day} at {time}",
        "notification.schedule.onDay": "{day}",
        "notification.digest.title": "🔔 Daily digest - {date}",
        "notification.digest.more": "{count} more",
        "notification.test.title": "Plot test notification",
        "notification.test.body": "If you see this message, your notification is connected properly.",
        "notification.failure.connectionInvalid": "Invalid notification connection details",
        "notification.failure.sendFailed": "Could not send notification",
        "notification.failure.discordRejected": "Discord rejected the notification",
        "notification.failure.slackRejected": "Slack rejected the notification",
        "notification.failure.ntfyRejected": "ntfy rejected the notification",
        "notification.failure.connectionUnreadable": "Could not load notification connection details",
        "notification.failure.providerRejected": "The notification provider rejected the delivery",
        "release.descriptor.release": "Release",
        "release.descriptor.episode": "Episode",
        "release.descriptor.episodeNumber": "Episode {numbers}",
        "release.descriptor.episodes": "Episodes {numbers}",
        "release.descriptor.seasonEpisode": "Season {season}, Episode {numbers}",
        "release.descriptor.seasonEpisodes": "Season {season}, Episodes {numbers}",
        "release.descriptor.specialEpisode": "Special Episode {numbers}",
        "release.descriptor.specialEpisodes": "Special Episodes {numbers}",
        "release.descriptor.numberRange": "{first}–{last}",
        "release.descriptor.specialCode": "Special {episodes}",
        "release.type.premiere": "Premiere",
        "release.type.limited": "Limited release",
        "release.type.theatrical": "Theatrical release",
        "release.type.digital": "Digital release",
        "release.type.physical": "Physical release",
        "release.type.tv": "TV release",
        "release.byMediaType.movie": "Release",
        "release.byMediaType.tv": "Release",
        "release.byMediaType.anime": "Premiere",
        "release.byMediaType.manga": "Publication",
        "release.byMediaType.game": "Release",
        "release.byMediaType.book": "Publication",
        "release.country.KR": "South Korea",
        "release.country.US": "United States",
        "release.country.JP": "Japan",
        "release.withCountry": "{release}, {country}",
        "release.withPlatforms": "{release} on {platforms}",
        "release.withMorePlatforms": "{release} on {platforms}, and more",
        "calendar.name": "Plot release schedule",
        "calendar.provider": "Provider: {source}",
    },
}

DEFAULT_LANGUAGE = "ko"
PLACE = re.compile(r"\{(\w+)(?::(을|이|은|과|으로))?\}")


def user_language(user) -> str:
    """The language a user reads Plot in; ko for one without preferences or with a language not worded here.

    Only reads the preferences, so a notification pass costs the same one query whether or not they exist yet.
    """
    from .models import UserPreferences

    language = UserPreferences.objects.filter(user=user).values_list("language", flat=True).first()
    return language if language in MESSAGES else DEFAULT_LANGUAGE


def message(language: str, key: str, **params: str | int) -> str:
    """The text for a key in a language, its `{name}` places filled; a place without a value is left as it is."""
    text = MESSAGES.get(language, MESSAGES[DEFAULT_LANGUAGE])[key]

    def fill(match: re.Match) -> str:
        name, particle = match.groups()
        if name not in params:
            return match.group(0)
        value = str(params[name])
        return josa(value, particle) if particle else value

    return PLACE.sub(fill, text)
