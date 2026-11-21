import re

from django.db import migrations, models

# The Korean names releases were saved with before they were kept as fields, read back into those fields.
# TMDB: an optional country, then the kind of release ("한국 극장 개봉"); "개봉" alone had no kind.
TMDB_LABEL = re.compile(r"^(?:(한국|미국|일본) )?(프리미어|제한 상영|극장 개봉|디지털 공개|패키지 출시|TV 공개|개봉)$")
COUNTRIES = {"한국": "KR", "미국": "US", "일본": "JP"}
TMDB_TYPES = {
    "프리미어": "premiere", "제한 상영": "limited", "극장 개봉": "theatrical", "디지털 공개": "digital",
    "패키지 출시": "physical", "TV 공개": "tv", "개봉": "",
}
# IGDB: "출시", or "출시 · PC, Switch" with " 외" after the first three platforms.
IGDB_LABEL = re.compile(r"^출시(?: · (?P<platforms>.+?)(?P<more> 외)?)?$")
# A release dated from a work's own metadata was named by its kind of work.
MEDIA_TYPE_NAMES = {"공개", "방영 시작", "출간"}


def read_back(label):
    """The fields a saved release name stands for, or None for a name these forms do not cover."""
    if match := TMDB_LABEL.fullmatch(label):
        country, kind = match.groups()
        return {"release_type": TMDB_TYPES[kind], "region": COUNTRIES.get(country, ""), "platforms": []}
    if match := IGDB_LABEL.fullmatch(label):
        # A name cut at three platforms keeps those three until the next schedule refresh lists them all.
        platforms = match.group("platforms")
        return {"release_type": "", "region": "", "platforms": platforms.split(", ") if platforms else []}
    if label in MEDIA_TYPE_NAMES:
        return {"release_type": "", "region": "", "platforms": []}
    return None


def name_releases_by_fields(apps, schema_editor):
    ReleaseEvent = apps.get_model("media", "ReleaseEvent")
    changed = []
    for event in ReleaseEvent.objects.filter(kind="release").exclude(label="").only("id", "label"):
        fields = read_back(event.label)
        if fields is None:
            continue
        event.label = ""
        for name, value in fields.items():
            setattr(event, name, value)
        changed.append(event)
    ReleaseEvent.objects.bulk_update(changed, ["label", "release_type", "region", "platforms"], batch_size=500)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0071_unique_release_episode"),
    ]

    operations = [
        migrations.AddField(
            model_name="releaseevent",
            name="release_type",
            field=models.CharField(
                blank=True,
                choices=[
                    ("", "By media type"), ("premiere", "Premiere"), ("limited", "Limited theatrical"),
                    ("theatrical", "Theatrical"), ("digital", "Digital"), ("physical", "Physical"), ("tv", "TV"),
                ],
                default="",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="region",
            field=models.CharField(blank=True, default="", max_length=2),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="platforms",
            field=models.JSONField(blank=True, default=list),
        ),
        # Upgrades do not go back; an update gone wrong is undone from the dump taken before it.
        migrations.RunPython(name_releases_by_fields, migrations.RunPython.noop),
    ]
