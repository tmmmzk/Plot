from django.db import migrations, models
from django.utils.text import slugify

# A work's address no longer needs its type to be told apart, so the type in a link can follow the work's category.
# Where works of different types shared an address the oldest keeps it, and the others remember it in `previous_slugs`:
# a link to them names their type, which still finds them. The address a restored work kept in its metadata moves
# there too, so there is one place for the addresses a work gave up.


def free_slug(work: dict, taken: set[str]) -> str:
    """The first address of the kind a new work would get that no work holds."""
    slug = work["slug"]
    provider = slugify(work["primary_provider"])
    provider_id = slugify(work["primary_provider_id"], allow_unicode=True)[:40]
    suffixes = []
    if work["release_year"]:
        suffixes.append(f"-{work['release_year']}")
    if provider:
        suffixes.append(f"-{provider}")
    if provider and provider_id:
        suffixes.append(f"-{provider}-{provider_id}")
    suffixes.append(f"-{work['media_type']}")
    index = 2
    while True:
        for suffix in suffixes:
            candidate = f"{slug[:280 - len(suffix)]}{suffix}".strip("-")
            if candidate not in taken:
                return candidate
        suffixes = [f"-{index}"]
        index += 1


def replacement_slugs(works: list[dict], taken: set[str]) -> dict[int, str]:
    """The new address of every work but the oldest of each shared address, by work ID."""
    taken = set(taken)
    held: set[str] = set()
    replaced: dict[int, str] = {}
    for work in sorted(works, key=lambda item: item["id"]):
        if work["slug"] not in held:
            held.add(work["slug"])
            continue
        replaced[work["id"]] = free_slug(work, taken)
        taken.add(replaced[work["id"]])
    return replaced


def move_restored_slugs(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(metadata__has_key="restored_from_slug"):
        metadata = dict(media.metadata)
        slug = metadata.pop("restored_from_slug")
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, previous_slugs=[slug])


def separate_shared_slugs(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    shared = (
        MediaItem.objects.values("slug").annotate(works=models.Count("id")).filter(works__gt=1).values("slug")
    )
    fields = ("id", "slug", "previous_slugs", "media_type", "release_year", "primary_provider", "primary_provider_id")
    works = {work["id"]: work for work in MediaItem.objects.filter(slug__in=shared).values(*fields)}
    taken = set(MediaItem.objects.values_list("slug", flat=True))
    for media_id, slug in replacement_slugs(list(works.values()), taken).items():
        work = works[media_id]
        MediaItem.objects.filter(pk=media_id).update(slug=slug, previous_slugs=[*work["previous_slugs"], work["slug"]])


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0068_tracking_event_origin"),
    ]

    operations = [
        migrations.AddField(
            model_name="mediaitem",
            name="previous_slugs",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.RemoveConstraint(model_name="mediaitem", name="unique_media_type_slug"),
        migrations.RunPython(move_restored_slugs, migrations.RunPython.noop),
        migrations.RunPython(separate_shared_slugs, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="mediaitem",
            constraint=models.UniqueConstraint(fields=("slug",), name="unique_media_slug"),
        ),
    ]
