from django.db import migrations


def remove_provider(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.filter(provider_key="naver-books").delete()


def restore_provider(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.update_or_create(
        provider_key="naver-books",
        defaults={
            "display_name": "Naver Books",
            "enabled": False,
            "priority": 50,
            "media_types": ["book"],
            "capabilities": ["search", "metadata"],
            "settings": {"locale": "ko-KR"},
        },
    )


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0005_add_national_library_korea"),
    ]

    operations = [
        migrations.RunPython(remove_provider, restore_provider),
    ]
