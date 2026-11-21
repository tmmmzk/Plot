from __future__ import annotations

import logging

import httpx

from apps.core.api_errors import ApiError
from apps.core.messages import message

from .config import build_apprise_url, channel_config
from .models import NotificationChannel

logger = logging.getLogger(__name__)

# A send that fails gives the key of its reason in apps.core.messages, worded in the user's language where it is kept.
CONNECTION_INVALID = "notification.failure.connectionInvalid"
SEND_FAILED = "notification.failure.sendFailed"


def failure_text(language: str, failure: str) -> str:
    """A failed send's reason as kept with its channel or delivery."""
    return message(language, failure or SEND_FAILED)[:255]


def send_notification(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    try:
        direct_sender = DIRECT_SENDERS.get(channel.provider)
        if direct_sender:
            return direct_sender(channel, title=title, body=body, image_url=image_url)
        target_url = build_apprise_url(channel)
        return send_apprise_url(target_url, title=title, body=body)
    except ApiError:
        # A saved connection that no longer passes its own checks; the checks name the field when it is edited.
        return False, CONNECTION_INVALID
    except Exception:
        logger.exception("Notification delivery failed for channel %s", channel.pk)
        return False, SEND_FAILED


def send_discord_webhook(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config = channel_config(channel)
    embed = {
        "title": title[:256],
        "description": body[:4_096],
        "color": 0x4D63D8,
    }
    if image_url.startswith(("https://", "http://")):
        embed["thumbnail"] = {"url": image_url}
    response = httpx.post(
        config["webhook_url"],
        json={"allowed_mentions": {"parse": []}, "embeds": [embed]},
        timeout=10.0,
    )
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "notification.failure.discordRejected"


def _slack_markdown(value: str) -> str:
    escaped = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return escaped.replace("**", "*")


def send_slack_webhook(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config = channel_config(channel)
    section = {
        "type": "section",
        "text": {"type": "mrkdwn", "text": _slack_markdown(body)[:3_000]},
    }
    if image_url.startswith(("https://", "http://")):
        section["accessory"] = {
            "type": "image",
            "image_url": image_url,
            "alt_text": title[:2_000],
        }
    response = httpx.post(
        config["webhook_url"],
        json={
            "text": title[:4_000],
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": title[:150]}},
                section,
            ],
        },
        timeout=10.0,
    )
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "notification.failure.slackRejected"


def send_ntfy_notification(
    channel: NotificationChannel,
    *,
    title: str,
    body: str,
    image_url: str = "",
) -> tuple[bool, str]:
    config = channel_config(channel)
    payload = {
        "topic": config["topic"],
        "title": title,
        "message": body,
        "markdown": True,
    }
    if image_url.startswith(("https://", "http://")):
        payload["attach"] = image_url
    headers = {"Authorization": f"Bearer {config['token']}"} if config["token"] else None
    response = httpx.post(config["server_url"], json=payload, headers=headers, timeout=10.0)
    if 200 <= response.status_code < 300:
        return True, ""
    return False, "notification.failure.ntfyRejected"


# The providers in config.DIRECT_PROVIDERS, each with its own sender.
DIRECT_SENDERS = {
    NotificationChannel.Provider.DISCORD: send_discord_webhook,
    NotificationChannel.Provider.SLACK: send_slack_webhook,
    NotificationChannel.Provider.NTFY: send_ntfy_notification,
}


def send_apprise_url(target_url: str, *, title: str, body: str) -> tuple[bool, str]:
    import apprise

    client = apprise.Apprise()
    if not client.add(target_url):
        return False, "notification.failure.connectionUnreadable"
    if client.notify(title=title, body=body, body_format=apprise.NotifyFormat.MARKDOWN):
        return True, ""
    return False, "notification.failure.providerRejected"


def send_test_notification(channel: NotificationChannel, *, language: str) -> tuple[bool, str]:
    return send_notification(
        channel,
        title=message(language, "notification.test.title"),
        body=message(language, "notification.test.body"),
    )
