from django.db import migrations

# AniList's relation types when this ran, kept here so later changes to the live codes leave it alone.
ANILIST_RELATIONS = frozenset({
    "ADAPTATION", "ALTERNATIVE", "CHARACTER", "COMPILATION", "CONTAINS", "OTHER", "PARENT", "PREQUEL",
    "SEQUEL", "SIDE_STORY", "SOURCE", "SPIN_OFF", "SUMMARY",
})

# Stored structures named relations in Korean words, except AniList's own relation types. Rolling back
# gives each provider's words back. An AniList relation without a type used to read "RELATED"; it becomes
# "OTHER" and stays so.
RELATION_CODES = {
    "추천": "RECOMMENDATION", "컬렉션": "COLLECTION", "시리즈": "SERIES", "프랜차이즈": "FRANCHISE",
    "에디션": "VERSION", "원본": "VERSION_PARENT", "본편": "PARENT_GAME", "DLC": "DLC", "확장팩": "EXPANSION",
    "독립 확장팩": "STANDALONE_EXPANSION", "리메이크": "REMAKE", "리마스터": "REMASTER", "이식판": "PORT",
    "번들": "BUNDLE", "연관 작품": "OTHER",
}
RELATION_WORDS = {
    "anilist": {"RECOMMENDATION": "추천"},
    "tmdb": {"RECOMMENDATION": "추천", "COLLECTION": "컬렉션"},
    "igdb": {code: word for word, code in RELATION_CODES.items() if code not in {"RECOMMENDATION", "COLLECTION"}},
}


def _to_code(provider, relation):
    if relation in ANILIST_RELATIONS:
        return relation
    return RELATION_CODES.get(relation, "OTHER")


def _to_words(provider, relation):
    return RELATION_WORDS.get(provider, {}).get(relation, relation)


def convert_relations(convert):
    def run(apps, schema_editor):
        Snapshot = apps.get_model("media", "MediaStructureSnapshot")
        for snapshot in Snapshot.objects.exclude(payload__related=[]).iterator(chunk_size=200):
            payload = snapshot.payload
            related = payload.get("related") if isinstance(payload, dict) else None
            if not isinstance(related, list):
                continue
            changed = False
            for item in related:
                if isinstance(item, dict) and "relation" in item:
                    relation = convert(payload.get("provider"), item["relation"])
                    changed |= relation != item["relation"]
                    item["relation"] = relation
            if changed:
                Snapshot.objects.filter(pk=snapshot.pk).update(payload=payload)
    return run


class Migration(migrations.Migration):
    dependencies = [("media", "0042_backfill_screen_game")]
    operations = [migrations.RunPython(convert_relations(_to_code), convert_relations(_to_words))]
