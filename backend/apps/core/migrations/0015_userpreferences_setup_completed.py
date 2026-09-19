from django.conf import settings
from django.db import migrations, models


def create_preferences_for_existing_users(apps, schema_editor):
    app_label, model_name = settings.AUTH_USER_MODEL.split(".", 1)
    User = apps.get_model(app_label, model_name)
    UserPreferences = apps.get_model("core", "UserPreferences")
    existing_user_ids = UserPreferences.objects.values_list("user_id", flat=True)
    UserPreferences.objects.bulk_create(
        UserPreferences(user_id=user_id, setup_completed=True)
        for user_id in User.objects.exclude(id__in=existing_user_ids).values_list("id", flat=True).iterator()
    )


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0014_drop_legacy_search_providers"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="setup_completed",
            field=models.BooleanField(default=True),
        ),
        migrations.RunPython(create_preferences_for_existing_users, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="userpreferences",
            name="setup_completed",
            field=models.BooleanField(default=False),
        ),
    ]
