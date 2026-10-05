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

The common request client sends `X-Plot-Catalog-Contract: credits-1,titles-1,publication-2,tracking-1,contributors-1,screen-2,game-2,relations-1,overview-1`. Changed
catalog and library responses require it. A missing or different value returns
409 with `code: contract_mismatch` and a refresh notice before reads or writes.
Other 409 responses keep their own error messages.

Record responses use server-assigned `playthrough` and `tracking_scope`; `repeats` remains only in the database, historical events, and backups. `classification` separates automatic, override (nullable), and effective category without changing the native `media_type` or progress unit. Writes use `library_category_override`: omit to keep the choice, null for automatic, or a category to pin it. Catalog-only search metadata still describes automatic classification.
