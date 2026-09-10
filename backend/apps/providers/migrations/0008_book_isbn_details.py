from django.db import migrations


def enable_details(apps, schema_editor):
    Provider = apps.get_model("providers", "ProviderConfig")
    for provider in Provider.objects.filter(provider_key__in=["kakao-books", "national-library-korea"]):
        provider.capabilities = list(dict.fromkeys([*provider.capabilities, "details"]))
        provider.save(update_fields=["capabilities"])


def disable_details(apps, schema_editor):
    Provider = apps.get_model("providers", "ProviderConfig")
    for provider in Provider.objects.filter(provider_key__in=["kakao-books", "national-library-korea"]):
        provider.capabilities = [value for value in provider.capabilities if value != "details"]
        provider.save(update_fields=["capabilities"])


class Migration(migrations.Migration):
    dependencies = [("providers", "0007_add_yes24")]
    operations = [migrations.RunPython(enable_details, disable_details)]
