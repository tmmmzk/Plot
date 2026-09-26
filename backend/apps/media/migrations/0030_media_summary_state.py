from django.db import migrations, models


def record_backfilled_version(apps, schema_editor):
    # 0029 filled every summary with the version 1 rules, so the first start need not redo them.
    apps.get_model("media", "MediaSummaryState").objects.create(pk=1, version=1)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0029_smart_lists"),
    ]

    operations = [
        migrations.CreateModel(
            name="MediaSummaryState",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("version", models.PositiveIntegerField(default=0)),
            ],
        ),
        migrations.RunPython(record_backfilled_version, migrations.RunPython.noop),
    ]
