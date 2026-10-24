from django.db import migrations


def add_provider(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.update_or_create(
        provider_key="myanimelist",
        defaults={
            "display_name": "MyAnimeList",
            "enabled": False,
            "priority": 80,
            "media_types": ["anime", "manga"],
            "capabilities": ["rating"],
            "settings": {},
        },
    )


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0009_remove_provider_health"),
    ]

    operations = [
        migrations.RunPython(add_provider, migrations.RunPython.noop),
    ]
