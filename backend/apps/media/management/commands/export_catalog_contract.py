from django.core.management.base import BaseCommand, CommandError

from apps.media.catalog_contract import CONTRACT_PATH, serialized_contract


class Command(BaseCommand):
    help = "Export the changed catalog schemas from OpenAPI, or verify their checked-in snapshot."

    def add_arguments(self, parser):
        parser.add_argument("--check", action="store_true")

    def handle(self, *args, **options):
        value = serialized_contract()
        if options["check"]:
            if not CONTRACT_PATH.exists() or CONTRACT_PATH.read_text() != value:
                raise CommandError("Catalog OpenAPI snapshot is out of date. Run export_catalog_contract.")
        else:
            CONTRACT_PATH.write_text(value)
        self.stdout.write("Catalog OpenAPI contract verified" if options["check"] else "Catalog OpenAPI contract exported")
