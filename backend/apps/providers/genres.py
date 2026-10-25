"""Genres as keys, the same whatever provider or language they came from. The library filters by these keys and
the screen gives them their names.
"""

ANILIST_GENRE_KEYS = {
    "Action": "action",
    "Adventure": "adventure",
    "Comedy": "comedy",
    "Drama": "drama",
    "Ecchi": "ecchi",
    "Fantasy": "fantasy",
    "Hentai": "hentai",
    "Horror": "horror",
    "Mahou Shoujo": "mahou_shoujo",
    "Mecha": "mecha",
    "Music": "music",
    "Mystery": "mystery",
    "Psychological": "psychological",
    "Romance": "romance",
    "Sci-Fi": "sci_fi",
    "Slice of Life": "slice_of_life",
    "Sports": "sports",
    "Supernatural": "supernatural",
    "Thriller": "thriller",
}
IGDB_GENRE_KEYS = {
    "Adventure": "adventure",
    "Arcade": "arcade",
    "Card & Board Game": "card_and_board",
    "Fighting": "fighting",
    "Hack and slash/Beat 'em up": "hack_and_slash",
    "Indie": "indie",
    "MOBA": "moba",
    "Music": "music",
    "Pinball": "pinball",
    "Platform": "platformer",
    "Point-and-click": "point_and_click",
    "Puzzle": "puzzle",
    "Quiz/Trivia": "quiz",
    "Racing": "racing",
    "Real Time Strategy (RTS)": "real_time_strategy",
    "Role-playing (RPG)": "rpg",
    "Shooter": "shooter",
    "Simulator": "simulation",
    "Sport": "sports",
    "Strategy": "strategy",
    "Tactical": "tactical",
    "Turn-based strategy (TBS)": "turn_based_strategy",
    "Visual Novel": "visual_novel",
}
# TMDB's English names (apps.providers.normalization.TMDB_GENRES); its TV genres combine two.
TMDB_GENRE_KEYS = {
    "Action": ("action",),
    "Adventure": ("adventure",),
    "Animation": ("animation",),
    "Comedy": ("comedy",),
    "Crime": ("crime",),
    "Documentary": ("documentary",),
    "Drama": ("drama",),
    "Family": ("family",),
    "Fantasy": ("fantasy",),
    "History": ("history",),
    "Horror": ("horror",),
    "Music": ("music",),
    "Mystery": ("mystery",),
    "Romance": ("romance",),
    "Science Fiction": ("sci_fi",),
    "TV Movie": ("tv_movie",),
    "Thriller": ("thriller",),
    "War": ("war",),
    "Western": ("western",),
    "Action & Adventure": ("action", "adventure"),
    "Kids": ("kids",),
    "News": ("news",),
    "Reality": ("reality",),
    "Sci-Fi & Fantasy": ("sci_fi", "fantasy"),
    "Soap": ("soap",),
    "Talk": ("talk",),
    "War & Politics": ("war", "politics"),
}
# The Korean names the library used before these keys, and TMDB's own Korean and Japanese names from when its language
# was set per provider. Works fetched before and smart list rules saved before still hold them; they are read as keys
# rather than rewritten.
EARLIER_GENRE_NAMES = {
    "액션": ("action",), "모험": ("adventure",), "어드벤처": ("adventure",), "애니메이션": ("animation",),
    "코미디": ("comedy",), "범죄": ("crime",), "다큐멘터리": ("documentary",), "드라마": ("drama",), "가족": ("family",),
    "판타지": ("fantasy",), "역사": ("history",), "공포": ("horror",), "음악": ("music",), "미스터리": ("mystery",),
    "로맨스": ("romance",), "SF": ("sci_fi",), "TV 영화": ("tv_movie",), "스릴러": ("thriller",), "전쟁": ("war",),
    "서부": ("western",), "키즈": ("kids",), "뉴스": ("news",), "리얼리티": ("reality",), "연속극": ("soap",),
    "토크": ("talk",), "정치": ("politics",), "에치": ("ecchi",), "성인": ("hentai",), "마법소녀": ("mahou_shoujo",),
    "메카": ("mecha",), "심리": ("psychological",), "일상": ("slice_of_life",), "스포츠": ("sports",),
    "초자연": ("supernatural",), "아케이드": ("arcade",), "카드·보드": ("card_and_board",), "격투": ("fighting",),
    "핵 앤 슬래시": ("hack_and_slash",), "인디": ("indie",), "핀볼": ("pinball",), "플랫포머": ("platformer",),
    "포인트 앤 클릭": ("point_and_click",), "퍼즐": ("puzzle",), "퀴즈": ("quiz",), "레이싱": ("racing",),
    "실시간 전략": ("real_time_strategy",), "슈팅": ("shooter",), "시뮬레이션": ("simulation",), "전략": ("strategy",),
    "전술": ("tactical",), "MOBA": ("moba",), "RPG": ("rpg",), "턴제 전략": ("turn_based_strategy",), "비주얼 노벨": ("visual_novel",),
    "액션 & 어드벤처": ("action", "adventure"), "SF & 판타지": ("sci_fi", "fantasy"), "전쟁 & 정치": ("war", "politics"),
    "アクション": ("action",), "アドベンチャー": ("adventure",), "アニメーション": ("animation",), "コメディ": ("comedy",),
    "犯罪": ("crime",), "ドキュメンタリー": ("documentary",), "ドラマ": ("drama",), "ファミリー": ("family",),
    "ファンタジー": ("fantasy",), "履歴": ("history",), "ホラー": ("horror",), "音楽": ("music",), "謎": ("mystery",),
    "ロマンス": ("romance",), "サイエンスフィクション": ("sci_fi",), "テレビ映画": ("tv_movie",), "スリラー": ("thriller",),
    "戦争": ("war",), "西洋": ("western",),
}
GENRE_KEYS = (
    set(ANILIST_GENRE_KEYS.values()) | set(IGDB_GENRE_KEYS.values())
    | {key for keys in TMDB_GENRE_KEYS.values() for key in keys}
)


def genre_keys(provider_key: str, names: list) -> list[str]:
    """A work's genres as keys. A name no table knows stays as it came, so a new genre still shows and filters."""
    keys: list[str] = []
    for genre in names:
        name = str(genre).strip()
        if provider_key == "anilist" and name in ANILIST_GENRE_KEYS:
            keys.append(ANILIST_GENRE_KEYS[name])
        elif provider_key == "igdb" and name in IGDB_GENRE_KEYS:
            keys.append(IGDB_GENRE_KEYS[name])
        elif provider_key == "tmdb" and name in TMDB_GENRE_KEYS:
            keys.extend(TMDB_GENRE_KEYS[name])
        else:
            keys.extend(EARLIER_GENRE_NAMES.get(name, (name,)))
    return list(dict.fromkeys(key for key in keys if key))


def rule_genre_keys(values: list[str]) -> list[str]:
    """Genre values of a smart list rule as keys. Rules saved before keys hold the library's Korean names, or TMDB's
    English ones on a server that fetched TMDB in English."""
    keys: list[str] = []
    for value in values:
        if value in GENRE_KEYS:
            keys.append(value)
        else:
            keys.extend(TMDB_GENRE_KEYS.get(value) or EARLIER_GENRE_NAMES.get(value, (value,)))
    return list(dict.fromkeys(keys))
