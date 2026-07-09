from django.db import migrations, models


BUILTIN_PROVIDER_KEYS = [
    "tmdb",
    "anilist",
    "igdb",
    "kakao-books",
    "naver-books",
    "open-library",
]


def enable_builtin_providers(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.filter(provider_key__in=BUILTIN_PROVIDER_KEYS).update(enabled=True)


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0002_seed_builtin_providers"),
    ]

    operations = [
        migrations.AlterField(
            model_name="providerconfig",
            name="enabled",
            field=models.BooleanField(default=True),
        ),
        migrations.RunPython(enable_builtin_providers, migrations.RunPython.noop),
    ]

