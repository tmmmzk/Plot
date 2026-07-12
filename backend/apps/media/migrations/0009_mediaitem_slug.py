from django.db import migrations, models
from django.utils.text import slugify


def populate_media_slugs(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    used: set[tuple[str, str]] = set()

    for item in MediaItem.objects.order_by("id").iterator():
        base = slugify(item.title, allow_unicode=True)[:220].strip("-")
        if not base:
            base = slugify(
                f"{item.primary_provider}-{item.primary_provider_id}",
                allow_unicode=True,
            )[:220].strip("-") or "untitled"

        suffixes = [""]
        if item.release_year:
            suffixes.append(f"-{item.release_year}")
        if item.primary_provider:
            suffixes.append(f"-{slugify(item.primary_provider)}")
        provider_id = slugify(item.primary_provider_id, allow_unicode=True)[:40]
        if item.primary_provider and provider_id:
            suffixes.append(f"-{slugify(item.primary_provider)}-{provider_id}")

        selected = ""
        for suffix in suffixes:
            candidate = f"{base}{suffix}"[:280].strip("-")
            if candidate and (item.media_type, candidate) not in used:
                selected = candidate
                break

        index = 2
        while not selected:
            suffix = f"-{index}"
            candidate = f"{base[:280 - len(suffix)]}{suffix}".strip("-")
            if (item.media_type, candidate) not in used:
                selected = candidate
                break
            index += 1

        item.slug = selected
        item.save(update_fields=["slug"])
        used.add((item.media_type, selected))


class Migration(migrations.Migration):
    dependencies = [("media", "0008_trackingentry_decimal_progress")]

    operations = [
        migrations.AddField(
            model_name="mediaitem",
            name="slug",
            field=models.SlugField(allow_unicode=True, default="", max_length=280),
            preserve_default=False,
        ),
        migrations.RunPython(populate_media_slugs, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="mediaitem",
            constraint=models.UniqueConstraint(
                fields=("media_type", "slug"),
                name="unique_media_type_slug",
            ),
        ),
    ]
