"""Export only the changed public domain from Ninja's OpenAPI schema."""

import json
from pathlib import Path

from apps.media.contract import CATALOG_CONTRACT

CONTRACT_PATH = Path(__file__).with_name("catalog_contract.openapi.json")


def catalog_openapi() -> dict:
    from plot.api import api
    schema = api.get_openapi_schema()
    schemas = schema["components"]["schemas"]
    selected = {}

    def include(name):
        if name in selected:
            return
        selected[name] = schemas[name]
        def visit(value):
            if isinstance(value, dict):
                ref = value.get("$ref")
                if ref and ref.startswith("#/components/schemas/"):
                    include(ref.rsplit("/", 1)[1])
                for item in value.values():
                    visit(item)
            elif isinstance(value, list):
                for item in value:
                    visit(item)
        visit(schemas[name])

    for root in ("CatalogOut", "CharacterDetailOut", "PersonDetailOut", "SearchResultOut", "SearchHitOut", "CatalogDetailOut", "StructureItemOut",
                 "MediaItemOut", "TrackingRecordOut", "TrackingChangeOut", "EpisodeWatchChangeOut", "ItemChangeOut", "AddLibraryOut", "LibraryRecordOut", "LibraryPageOut", "LibraryCountOut", "HomeSectionOut",
                 "MediaListItemOut", "MediaStructureOut", "StatsActivityOut", "StatsRankingOut", "StatsReplayOut", "StatsSummaryOut", "TimelineOut", "TrackingEventOut", "ReleaseEventOut", "MediaSeedIn", "AddLibraryItemIn", "TrackingCreateIn",
                 "TrackingPatchIn", "ItemPatchIn", "CharacterCreditPageOut", "PerformerCreditPageOut", "RatingOut",
                 "NotificationSettingsOut", "NotificationSettingsPatchIn", "ExcludedMediaIn", "ExcludedMediaOut",
                 "ShelfFillIn", "ShelfFillOut"):
        include(root)
    return {"openapi": schema["openapi"], "info": {"title": "Plot catalog contract", "version": CATALOG_CONTRACT}, "paths": {}, "components": {"schemas": selected}}


def serialized_contract() -> str:
    return json.dumps(catalog_openapi(), ensure_ascii=False, indent=2, sort_keys=True) + "\n"
