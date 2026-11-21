from django.db import migrations, models

# The name a passkey registered without one was given; it now keeps none, for the screen to name in its language.
SAVED_DEFAULT_NAME = "내 패스키"


def unname_default_passkeys(apps, schema_editor):
    apps.get_model("core", "PasskeyCredential").objects.filter(name=SAVED_DEFAULT_NAME).update(name="")


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0018_userpreferences_language"),
    ]

    operations = [
        migrations.AlterField(
            model_name="passkeycredential",
            name="name",
            field=models.CharField(blank=True, max_length=80),
        ),
        # Upgrades do not go back; an update gone wrong is undone from the dump taken before it.
        migrations.RunPython(unname_default_passkeys, migrations.RunPython.noop),
    ]
