from django.db import migrations, models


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
    ]
