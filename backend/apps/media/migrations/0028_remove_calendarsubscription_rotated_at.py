from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0027_calendarsubscription"),
    ]

    operations = [
        migrations.RemoveField(
            model_name="calendarsubscription",
            name="rotated_at",
        ),
    ]
