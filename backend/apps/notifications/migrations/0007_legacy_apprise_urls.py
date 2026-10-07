from urllib.parse import urlparse

from django.db import migrations

from apps.providers.crypto import decrypt_json, encrypt_json

# Providers that once stored a whole Apprise URL instead of their own fields.
LEGACY_URL_PROVIDERS = (
    "apprise-api", "bark", "chanify", "guilded", "home-assistant", "ifttt", "matrix", "rocket-chat", "synology-chat", "webex",
)


def move_to_apprise_url(apps, schema_editor):
    """A channel stored as one Apprise URL keeps working as an "Apprise URL" channel with the same URL."""
    NotificationChannel = apps.get_model("notifications", "NotificationChannel")
    for channel in NotificationChannel.objects.filter(provider__in=LEGACY_URL_PROVIDERS):
        config = decrypt_json(channel.encrypted_config)
        if set(config) != {"service_url"}:
            continue
        channel.provider = "apprise"
        channel.encrypted_config = encrypt_json({"service_url": config["service_url"]})
        channel.destination_label = f"Apprise URL · {urlparse(config['service_url']).scheme.lower()}"[:160]
        channel.save(update_fields=["provider", "encrypted_config", "destination_label"])


class Migration(migrations.Migration):
    dependencies = [
        ("notifications", "0006_add_apprise_url_provider"),
    ]

    # The old form needs no way back: an "Apprise URL" channel sends the same URL on any version.
    operations = [migrations.RunPython(move_to_apprise_url, migrations.RunPython.noop)]
