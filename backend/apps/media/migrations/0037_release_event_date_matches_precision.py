from django.db import migrations, models


class Migration(migrations.Migration):
    # A separate migration: PostgreSQL cannot alter a table in the transaction that just updated its rows.
    dependencies = [("media", "0036_release_event_release_date")]

    operations = [
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.CheckConstraint(
                condition=models.Q(("precision", "date"), ("release_date__isnull", False))
                | models.Q(("precision", "datetime"), ("release_date__isnull", True)),
                name="release_event_date_matches_precision",
            ),
        ),
    ]
