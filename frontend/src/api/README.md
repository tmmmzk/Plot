# Frontend API boundaries

Each feature imports its API module and response types directly. `api/index.ts` and
`types.ts` exist only as compatibility entry points for code outside this source
tree; application code must not import them.

Credits, character/person details, original titles, classification and tracking scope types come from the Django Ninja schemas in
`backend/apps/media/catalog_contract.openapi.json`. `openapi-typescript` is pinned
to generate `src/types/catalog.generated.ts`; the rest of the response types stay
handwritten. Shared credits and title fixtures also connect backend API and frontend
rendering tests.

After changing these schemas, run `python manage.py export_catalog_contract`
from `backend`, then `npm run catalog:types` from `frontend`. CI checks both the
snapshot (`export_catalog_contract --check`) and generated types
(`npm run catalog:check`). Do not edit the generated file directly.

The common request client sends `X-Plot-Catalog-Contract: credits-1,titles-1,publication-2,tracking-1,contributors-1,screen-2,game-2,relations-1,overview-1,items-1`. Changed
catalog and library responses require it. A missing or different value returns
409 with `code: contract_mismatch` and a refresh notice before reads or writes.
Other 409 responses keep their own error messages.

A library work is read by its media ID: `/items/{id}` is the work (facts, the user's images and
category), `/items/{id}/trackings` its records, and `/items/{id}/structure` its seasons and related
works, so the detail screen requests all three at once. Record requests (`/trackings/{id}` and its
`progress`, `playthroughs` and `seasons/{n}`) answer with every record of the work and their library
rows; callers swap both into their caches instead of fetching the library again. Image, category and
refresh requests answer with the work and its library rows.

Records group their fields: `scope` (playthrough, season, parent record and, for a TV series, the
season it shows), `progress` (value, total, unit) and `dates` (each `null`, `{date}` or
`{unknown: true}`). Writes take the same groups and omit what they keep. `repeats` remains only in the
database, historical events, and backups. `classification` separates automatic, override (nullable),
and effective category without changing the native `media_type` or progress unit; it is the work's,
so it changes through `PATCH /items/{id}` with `library_category_override` (null for automatic), and
an addition carries it with the first record. Catalog-only search metadata still describes automatic
classification.
