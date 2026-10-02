# Frontend API boundaries

Each feature imports its API module and response types directly. `api/index.ts` and
`types.ts` exist only as compatibility entry points for code outside this source
tree; application code must not import them.

Credits, character/person details and original title types come from the Django Ninja schemas in
`backend/apps/media/catalog_contract.openapi.json`. `openapi-typescript` is pinned
to generate `src/types/catalog.generated.ts`; the rest of the response types stay
handwritten. Shared credits and title fixtures also connect backend API and frontend
rendering tests.

After changing these schemas, run `python manage.py export_catalog_contract`
from `backend`, then `npm run catalog:types` from `frontend`. CI checks both the
snapshot (`export_catalog_contract --check`) and generated types
(`npm run catalog:check`). Do not edit the generated file directly.

The common request client sends `X-Plot-Catalog-Contract: credits-1,titles-1`. Changed
catalog and library responses require it. A missing or different value returns
409 with `code: contract_mismatch` and a refresh notice before reads or writes.
Other 409 responses keep their own error messages.
