from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0013_userpreferences_library_sort"),
    ]

    operations = [
        migrations.RunSQL(
            sql="ALTER TABLE core_userpreferences DROP COLUMN IF EXISTS search_providers",
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]
