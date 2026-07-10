from django.db import migrations


def update_capabilities(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.filter(provider_key__in=("kakao-books", "naver-books")).update(
        capabilities=["search", "metadata"]
    )


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0003_enable_providers_by_default"),
    ]

    operations = [
        migrations.RunPython(update_capabilities, migrations.RunPython.noop),
    ]
