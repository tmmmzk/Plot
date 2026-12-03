# Frontend API boundaries

Each feature imports its API module and response types directly; there is no barrel
that re-exports them.

Credits, character/person details, original titles, classification and tracking scope types come from the Django Ninja schemas in
`backend/apps/media/catalog_contract.openapi.json`. `openapi-typescript` is pinned
to generate `src/types/catalog.generated.ts`; the rest of the response types stay
handwritten. Frontend tests build their data with these generated types, so a schema change that
breaks a test's data fails the type check.

After changing these schemas, run `python manage.py export_catalog_contract`
from `backend`, then `npm run catalog:types` from `frontend`. CI checks both the
snapshot (`export_catalog_contract --check`) and generated types
(`npm run catalog:check`). Do not edit the generated file directly.

The common request client sends `X-Plot-Catalog-Contract`, the server's `CATALOG_CONTRACT`
(`backend/apps/media/contract.py`) as the snapshot carries it; `npm run catalog:types` writes it into the
generated types and the browser tests read it from the snapshot. Changed
catalog and library responses require it. A missing or different value returns
409 with `code: contract_mismatch` and a refresh notice before reads or writes; `/api/bootstrap`, the app's
first request, checks it too, so an open tab of an older release is told to refresh before it reads anything else. Other 409 responses keep their own error messages.

A refusal raised as `ApiError(status, "code", **params)` answers `{code, params}` (and `field`, the input it marks, when
raised with one), plus one fixed `detail` telling
pages from before error codes to reload. The client words the code from the `apiErrors` dictionary; a code it does
not know comes from a newer server, so it shows the same reload notice as `contract_mismatch` and marks the error
`outdated`. Codes are snake_case words, the dictionary keys as sent. The backend lists its
codes in `backend/apps/core/api_error_codes.json` (its tests keep the file current), and a frontend test checks the
dictionary against it.

A library work is read by its media ID: `/items/{id}` is the work (facts, the user's images and
category), `/items/{id}/trackings` its records, and `/items/{id}/structure` its seasons and related
works, so the detail screen requests all three at once. Record requests (`/trackings/{id}` and its
`progress`, `playthroughs` and `seasons/{n}`) answer with every record of the work and their library
rows; callers swap both into their caches instead of fetching the library again. An episode watch is
recorded on the series record (`POST /trackings/{id}/seasons/{n}/episode-watches`) and, like its
deletion (`DELETE /episode-watches/{id}`), answers the same way with the season's watch list
(`season_number`, `watches`), since finishing a season also fills in its unrecorded episodes. Image, category and refresh requests answer with the work and its library rows.

A work's detail carries only the first twelve characters and performers with their totals. The whole
list is read page by page from `/items/{id}/credits/{characters|performers}` (a library work's stored
credits) or `/catalog/credits/{characters|performers}` (a catalog work's details). Callers send the
returned `next` back unchanged as `cursor`, with the same `query`; a 400 means the list changed and is
read again from its start. `state` is `complete` or `limited`: the server holds only part and never
reads more, as with an AniList work, which keeps its first page and links its whole list at AniList.
A season page shows its season's own cast instead (a TMDB season's `aggregate_credits`): its preview comes from
`/items/{id}/credits/group?group=` or `/catalog/credits/group?...&group=`, read apart from the season's structure
so either can fail alone, and its whole list from the same list requests with `group`. It is not stored with the
work; a library work's copy is read again once the work is refreshed.

A work's scores at rating sources (`GET /catalog/rating?source=&provider_key=&provider_id=&media_type=`: for each
site the source tells, its scores, how many gave each score, rankings and counts) are not stored with the work. The
detail screen asks each source in `source.rating_sources` on its own, only when the score card opens (a catalog
work gets the list from its details, which return only that field under `source`); the server keeps each answer
for a day, so a work costs a source at most one request a day.

A work's detail screen is addressed by its type and slug; `/library/entry/{id}` remains only as an
old link that turns into that address.

Records group their fields: `scope` (playthrough, season, parent record and, for a TV series, the
season it shows), `progress` (value, total, unit) and `dates` (each `null`, `{date}` or
`{unknown: true}`). A row of the library list (`GET /library` and the `library` of change responses) is the same record without its notes, plus `item`: the work's summary with its
`id`, `slug`, `classification`, `release_status`, `duration_minutes` and `next_release` (the work's next
episode, which screens show on a planned or in-progress series record). Writes take the same groups and omit what they keep. `repeats` remains only in the
database, historical events, and backups. `classification` separates automatic, override (nullable),
and effective category without changing the native `media_type` or progress unit; it is the work's,
so it changes through `PATCH /items/{id}` with `library_category_override` (null for automatic), and
an addition carries it with the first record. Search results and catalog details give only the
automatic category and what decided it, as `classification: {automatic, basis}`.

`catalog` holds facts only. The server's record of which fields a provider answered (`received`) stays
in storage. Search and discover results and catalog-only list items carry no `catalog`, only the
`preview` their card shows (`edition`, `volume`, `game_type`, `version_title`, the first three
`platforms` and `creators`); the catalog screen draws the work from its catalog detail alone, which
gives the same `preview` for a work opened without a search result. Genres
come as the keys the library's genre filter uses (`getGenreLabel` names them). The provider backdrop is the work's image
(`images.backdrop`), not an overview fact. Structure seasons give `status` (a release code worked out
from the episodes), `released_at`, `ended_at` and `rating` as objects; episodes and editions give
`released_at`, and a TMDB episode its `rating` too. `GET /library?media_id=` returns one work's rows, for a screen that saw the work's
details change.

Every response that points at a work names it the same way (`ItemSummaryOut`): `title`,
`original_title`, `media_type`, `release_year`, `source: {provider, id, url}` and
`images: {poster: {url}}`. Search and discover results, list items, related works and a person's or
character's appearances carry it, and the work response holds the same fields, so a screen reads
`source.id` or `images.poster.url` wherever the work came from. Search results, catalog details and
list items add the provider backdrop as `images.backdrop`; catalog details add the poster's
`images.point_color`. Provider display names come from the screen's `providerNames`. Additions send
the summary as the seed (`POST /library` as `item`, list additions as the body).

Activities give a record's change as `change: {before, after}` (null for a record's creation), in the
timeline and a work's history (`GET /items/{id}/events`) alike. A note change gives only whether there was
a note; the note itself stays in the stored history and backups. Both name the record an activity belongs to as `record` (ID, playthrough,
season and its poster). The timeline comes in pages of 100 activities; each page gives the works of its activities once in `items`, its
activities name them by `item_id`, and the next page is read with `next_cursor`. A watch adds `episode: {number, title}`. Calendar events
(`GET /release-events`) carry their work as `item` (summary, `id`, `slug`) and the provider whose schedule
gave them as `provider`. Screens open a work from these by its type and slug, and a season record's season.

Dates that may be partial (publication, season and episode dates, birthdays) are `PartialDate`:
`{value, precision}`, with `month_day` (`--MM-DD`) for a birthday without its year. Character and person
details give birth and death dates this way; a person has no `age`, since it depends on the day it is read,
and a character's `age` is the provider's own wording.

No response carries a display subtitle. The line under a title comes from the fields it used to repeat
(`getMediaByline`): a film or series' `original_title`, a game's `preview.platforms`, a book's
`preview.creators`. Related works give an IGDB edition's name as `version_title`;
structure items give an episode's `season_number` and `rating`, and an edition's `publishers` and `pages`.
