from django.db import migrations


def ensure_legacy_deprecated_default(apps, schema_editor):
    """Keep inserts compatible with the short-lived Naver deprecation migration."""
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    table_name = ProviderConfig._meta.db_table
    connection = schema_editor.connection
    with connection.cursor() as cursor:
        columns = {
            column.name
            for column in connection.introspection.get_table_description(cursor, table_name)
        }
    if "deprecated" not in columns:
        return
    if connection.vendor != "postgresql":
        return
    schema_editor.execute(
        f"ALTER TABLE {schema_editor.quote_name(table_name)} "
        f"ALTER COLUMN {schema_editor.quote_name('deprecated')} SET DEFAULT FALSE"
    )


def add_provider(apps, schema_editor):
    ProviderConfig = apps.get_model("providers", "ProviderConfig")
    ProviderConfig.objects.update_or_create(
        provider_key="yes24",
        defaults={
            "display_name": "YES24",
            "enabled": False,
            "priority": 50,
            "media_types": ["book"],
            "capabilities": ["search", "details", "covers"],
            "settings": {"locale": "ko-KR"},
        },
    )


class Migration(migrations.Migration):
    dependencies = [
        ("providers", "0006_remove_naver_books"),
    ]

    operations = [
        migrations.RunPython(ensure_legacy_deprecated_default, migrations.RunPython.noop),
        migrations.RunPython(add_provider, migrations.RunPython.noop),
    ]
