from django.db import migrations

# TMDB's genres by id in English, as apps.providers.normalization.TMDB_GENRES keeps them.
TMDB_GENRES = {
    12: "Adventure", 14: "Fantasy", 16: "Animation", 18: "Drama", 27: "Horror", 28: "Action", 35: "Comedy",
    36: "History", 37: "Western", 53: "Thriller", 80: "Crime", 99: "Documentary", 878: "Science Fiction",
    9648: "Mystery", 10402: "Music", 10749: "Romance", 10751: "Family", 10752: "War", 10759: "Action & Adventure",
    10762: "Kids", 10763: "News", 10764: "Reality", 10765: "Sci-Fi & Fantasy", 10766: "Soap", 10767: "Talk",
    10768: "War & Politics", 10770: "TV Movie",
}
# The Korean names TMDB gave, for works whose stored response no longer has the ids.
KOREAN_NAMES = {
    "모험": "Adventure", "어드벤처": "Adventure", "판타지": "Fantasy", "애니메이션": "Animation", "드라마": "Drama",
    "공포": "Horror", "액션": "Action", "코미디": "Comedy", "역사": "History", "서부": "Western", "스릴러": "Thriller",
    "범죄": "Crime", "다큐멘터리": "Documentary", "SF": "Science Fiction", "미스터리": "Mystery", "음악": "Music",
    "로맨스": "Romance", "가족": "Family", "전쟁": "War", "TV 영화": "TV Movie", "액션 & 어드벤처": "Action & Adventure",
    "SF & 판타지": "Sci-Fi & Fantasy", "전쟁 & 정치": "War & Politics",
}

# The library's names for TMDB's English ones, as apps.media.media_summary.TMDB_GENRE_LABELS_KO gives them.
KOREAN_LABELS = {
    "Action": ("액션",), "Adventure": ("모험",), "Animation": ("애니메이션",), "Comedy": ("코미디",), "Crime": ("범죄",),
    "Documentary": ("다큐멘터리",), "Drama": ("드라마",), "Family": ("가족",), "Fantasy": ("판타지",), "History": ("역사",),
    "Horror": ("공포",), "Music": ("음악",), "Mystery": ("미스터리",), "Romance": ("로맨스",), "Science Fiction": ("SF",),
    "TV Movie": ("TV 영화",), "Thriller": ("스릴러",), "War": ("전쟁",), "Western": ("서부",),
    "Action & Adventure": ("액션", "모험"), "Kids": ("키즈",), "News": ("뉴스",), "Reality": ("리얼리티",),
    "Sci-Fi & Fantasy": ("SF", "판타지"), "Soap": ("연속극",), "Talk": ("토크",), "War & Politics": ("전쟁", "정치"),
}


def _english(genres, raw_genres):
    if isinstance(raw_genres, list) and raw_genres and all(isinstance(item, dict) and item.get("id") in TMDB_GENRES for item in raw_genres):
        return list(dict.fromkeys(TMDB_GENRES[item["id"]] for item in raw_genres))
    return list(dict.fromkeys(KOREAN_NAMES.get(name, name) for name in genres))


def store_tmdb_genres_in_english(apps, schema_editor):
    """TMDB's genre names followed the metadata language; the stored ones become its English names, which the
    library turns into the same Korean names as before."""
    MediaItem = apps.get_model("media", "MediaItem")
    batch = []
    for media in MediaItem.objects.filter(primary_provider="tmdb").only("id", "metadata").iterator(chunk_size=500):
        metadata = media.metadata if isinstance(media.metadata, dict) else {}
        catalog = metadata.get("catalog") if isinstance(metadata.get("catalog"), dict) else {}
        raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
        overview = catalog.get("overview")
        stored = overview.get("genres") if isinstance(overview, dict) else None
        # A row that does not hold a list of names is left as it is rather than stopping the upgrade.
        if not isinstance(stored, list) or not all(isinstance(name, str) for name in stored):
            continue
        genres = _english(overview["genres"], raw.get("genres"))
        if genres != overview["genres"]:
            overview["genres"] = genres
            batch.append(media)
        if len(batch) == 500:
            MediaItem.objects.bulk_update(batch, ["metadata"])
            batch = []
    MediaItem.objects.bulk_update(batch, ["metadata"])


def translate_smart_list_genres(apps, schema_editor):
    """A server that fetched TMDB in English saved genre conditions in its English names; the library now names
    them in Korean. English names come only from TMDB, as AniList's and IGDB's were already Korean."""
    MediaList = apps.get_model("media", "MediaList")
    for media_list in MediaList.objects.exclude(rules={}).only("id", "rules"):
        rules = media_list.rules if isinstance(media_list.rules, dict) else {}
        conditions = rules.get("conditions") if isinstance(rules.get("conditions"), list) else []
        changed = False
        for condition in conditions:
            values = condition.get("values") if isinstance(condition, dict) and condition.get("field") == "genre" else None
            if not isinstance(values, list) or not all(isinstance(value, str) for value in values):
                continue
            translated = list(dict.fromkeys(label for value in values for label in KOREAN_LABELS.get(value, (value,))))
            if translated != values:
                condition["values"] = translated
                changed = True
        if changed:
            MediaList.objects.filter(pk=media_list.pk).update(rules=rules)


class Migration(migrations.Migration):

    dependencies = [
        ("media", "0064_drop_comic_boardgame"),
    ]

    operations = [
        migrations.RunPython(store_tmdb_genres_in_english, migrations.RunPython.noop),
        migrations.RunPython(translate_smart_list_genres, migrations.RunPython.noop),
    ]
