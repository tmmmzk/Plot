from django.db import migrations


PROVIDERS = [
    {
        "provider_key": "tmdb",
        "display_name": "TMDB",
        "priority": 10,
        "media_types": ["movie", "tv"],
        "capabilities": ["search", "details", "images", "episodes"],
        "settings": {"locale": "ko-KR", "fallback_locale": "en-US"},
    },
    {
        "provider_key": "anilist",
        "display_name": "AniList",
        "priority": 20,
        "media_types": ["anime", "manga"],
        "capabilities": ["search", "details", "progress_units"],
        "settings": {"locale": "en"},
    },
    {
        "provider_key": "igdb",
        "display_name": "IGDB",
        "priority": 30,
        "media_types": ["game"],
        "capabilities": ["search", "details", "covers"],
        "settings": {},
    },
    {
        "provider_key": "kakao-books",
        "display_name": "Kakao Books",
        "priority": 40,
        "media_types": ["book"],
        "capabilities": ["search", "details"],
        "settings": {"locale": "ko-KR"},
    },
    {
        "provider_key": "naver-books",
        "display_name": "Naver Books",
        "priority": 50,
        "media_types": ["book"],
        "capabilities": ["search", "details"],
        "settings": {"locale": "ko-KR"},
    },
    {
        "provider_key": "open-library",
        "display_name": "Open Library",
        "priority": 60,
        "media_types": ["book"],
        "capabilities": ["search", "details", "covers"],
        "settings": {"locale": "en"},
    },
]


def seed_providers(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    for provider in PROVIDERS:
        ProviderConfig.objects.update_or_create(
            provider_key=provider["provider_key"],
            defaults={
                "display_name": provider["display_name"],
                "enabled": True,
                "priority": provider["priority"],
                "media_types": provider["media_types"],
                "capabilities": provider["capabilities"],
                "settings": provider["settings"],
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(seed_providers, migrations.RunPython.noop),
    ]
