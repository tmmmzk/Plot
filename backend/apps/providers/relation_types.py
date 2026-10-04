"""How a related work relates to the one being shown. The screen supplies the words for each code."""

from typing import Literal

# AniList's own relation types come first, then recommendations, TMDB film collections and the IGDB
# game relations.
RelationCode = Literal[
    "ADAPTATION", "ALTERNATIVE", "CHARACTER", "COMPILATION", "CONTAINS", "OTHER", "PARENT", "PREQUEL",
    "SEQUEL", "SIDE_STORY", "SOURCE", "SPIN_OFF", "SUMMARY",
    "RECOMMENDATION", "COLLECTION",
    "SERIES", "FRANCHISE", "VERSION", "VERSION_PARENT", "PARENT_GAME",
    "DLC", "EXPANSION", "STANDALONE_EXPANSION", "REMAKE", "REMASTER", "PORT", "BUNDLE",
]
ANILIST_RELATIONS = frozenset({
    "ADAPTATION", "ALTERNATIVE", "CHARACTER", "COMPILATION", "CONTAINS", "OTHER", "PARENT", "PREQUEL",
    "SEQUEL", "SIDE_STORY", "SOURCE", "SPIN_OFF", "SUMMARY",
})
