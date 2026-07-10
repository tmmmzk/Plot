from django.db import migrations


def add_provider(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.update_or_create(
        provider_key="national-library-korea",
        defaults={
            "display_name": "국립중앙도서관",
            "enabled": False,
            "priority": 70,
            "media_types": ["book"],
            "capabilities": ["search", "metadata"],
            "settings": {"locale": "ko-KR"},
        },
    )


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0004_correct_book_provider_capabilities"),
    ]

    operations = [
        migrations.RunPython(add_provider, migrations.RunPython.noop),
    ]
