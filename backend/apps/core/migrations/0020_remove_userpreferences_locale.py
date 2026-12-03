from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0019_passkey_name_blank"),
    ]

    operations = [
        migrations.RemoveField(model_name="userpreferences", name="locale"),
    ]
