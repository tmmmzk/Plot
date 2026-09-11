import uuid

from django.db import migrations, models


def populate_backup_ids(apps, schema_editor):
    media_list_model = apps.get_model("media", "MediaList")
    for media_list in media_list_model.objects.filter(backup_id__isnull=True).iterator():
        media_list.backup_id = uuid.uuid4()
        media_list.save(update_fields=["backup_id"])


class Migration(migrations.Migration):

    dependencies = [
        ("media", "0023_medialist_medialistitem"),
    ]

    operations = [
        migrations.AddField(
            model_name="medialist",
            name="backup_id",
            field=models.UUIDField(editable=False, null=True),
        ),
        migrations.RunPython(populate_backup_ids, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="medialist",
            name="backup_id",
            field=models.UUIDField(default=uuid.uuid4, editable=False),
        ),
        migrations.AddConstraint(
            model_name="medialist",
            constraint=models.UniqueConstraint(
                fields=("user", "backup_id"),
                name="unique_user_media_list_backup_id",
            ),
        ),
    ]
