from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0007_rename_internal_identifiers"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="complete_all_tv_seasons",
            field=models.BooleanField(default=False),
        ),
    ]
