from django.db import migrations, models

LANGUAGES = {"ko", "en", "ja"}
COUNTRIES = {"KR", "US", "JP"}


def _language(settings: dict) -> str:
    language = str(settings.get("locale") or "").split("-", 1)[0].lower()
    return language if language in LANGUAGES else ""


def move_metadata_language(apps, schema_editor):
    """Keep what TMDB was set to, and drop the per-provider values the catalog settings replace."""
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    CatalogSettings = apps.get_model("providers", "CatalogSettings")
    providers = {provider.provider_key: provider for provider in ProviderConfig.objects.all()}
    tmdb = providers["tmdb"].settings if "tmdb" in providers else {}
    locale_country = str(tmdb.get("locale") or "").rsplit("-", 1)[-1].upper()
    CatalogSettings.objects.update_or_create(
        pk=1,
        defaults={
            "metadata_language": _language(tmdb) or "ko",
            "metadata_country": locale_country if locale_country in COUNTRIES else "KR",
        },
    )

    for provider in providers.values():
        settings = {
            key: value for key, value in provider.settings.items()
            if key not in {"locale", "fallback_locale", "region", "timezone"}
        }
        if settings != provider.settings:
            ProviderConfig.objects.filter(pk=provider.pk).update(settings=settings)


class Migration(migrations.Migration):

    dependencies = [
        ("providers", "0010_add_myanimelist"),
    ]

    operations = [
        migrations.CreateModel(
            name="CatalogSettings",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("metadata_language", models.CharField(choices=[("ko", "한국어"), ("en", "영어"), ("ja", "일본어")], default="ko", max_length=2)),
                ("metadata_country", models.CharField(choices=[("KR", "한국"), ("US", "미국"), ("JP", "일본")], default="KR", max_length=2)),
            ],
        ),
        migrations.RunPython(move_metadata_language, migrations.RunPython.noop),
    ]
