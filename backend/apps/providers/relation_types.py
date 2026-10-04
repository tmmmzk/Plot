"""How a related work relates to the one being shown. The screen supplies the words for each code."""

from typing import Literal, get_args

AniListRelation = Literal[
    "ADAPTATION", "ALTERNATIVE", "CHARACTER", "COMPILATION", "CONTAINS", "OTHER", "PARENT", "PREQUEL",
    "SEQUEL", "SIDE_STORY", "SOURCE", "SPIN_OFF", "SUMMARY",
]
# AniList's own relation types, then recommendations, TMDB film collections and the IGDB game relations.
RelationCode = Literal[
    AniListRelation,
    "RECOMMENDATION", "COLLECTION",
    "SERIES", "FRANCHISE", "VERSION", "VERSION_PARENT", "PARENT_GAME",
    "DLC", "EXPANSION", "STANDALONE_EXPANSION", "REMAKE", "REMASTER", "PORT", "BUNDLE",
]
ANILIST_RELATIONS = frozenset(get_args(AniListRelation))
