# Frontend API boundaries

Each feature imports its API module and response types directly. `api/index.ts` and
`types.ts` exist only as compatibility entry points for code outside this source
tree; application code must not import them.

The frontend keeps handwritten response types for now. Django Ninja's OpenAPI
document remains the server contract, while automated contract coverage is kept
for the responses where a mismatch is most costly: bootstrap, search pagination,
notification settings, data import, and security flows. Generated types can
replace those modules when the server schemas describe nested metadata without
open dictionaries; generating the current schema would mostly turn those fields
into `unknown` and would add a second name-mapping layer.
