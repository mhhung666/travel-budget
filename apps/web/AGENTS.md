# AGENTS.md

Follow the [repository rules](../../AGENTS.md) for versioning, commits, verification and
[project changelog](../../docs/changelog.md) updates. Web releases independently using this
app's `package.json.version`. Keep this guide under 150 lines and link to detailed documentation.

## Web and backend

- Travel Budget uses Next.js App Router, React, TypeScript, Mongoose, Shadcn UI, Tailwind and next-intl.
  [Server Actions](src/actions) handle most business operations. API routes serve public shares,
  MCP, exchange rates, cron jobs and the native `/api/v2` adapter.
- Web owns MongoDB models, migrations, authorization, final writes and external service SDKs.
  Mobile consumes HTTP only. Preserve money calculations, dates, Web cookies and privacy boundaries.
- For backend integrations read the [Web docs](docs/README.md), [architecture](docs/ARCHITECTURE.md)
  and [Mobile API](docs/MOBILE_API.md). Check [features](docs/FEATURES.md) for current behavior.
- Import [shared schemas and DTOs](../../packages/contracts/src/index.ts) from `@travel-budget/contracts`.
  [contract.ts](src/lib/mobile/contract.ts) only adapts exports. Update the canonical
  [OpenAPI](../../packages/contracts/openapi.json) with `pnpm contracts:generate` and verify with
  `pnpm contracts:check` from the repository root.

## Commands

Use Node.js 24 and the root lockfile. Install at the root with `pnpm install --frozen-lockfile`.
Add dependencies with `pnpm --filter @travel-budget/web add <package>`. Keep Web environment files,
migrations and generated assets in `apps/web`. Run the commands below there or use
`pnpm --filter @travel-budget/web <script>` (or `exec <tool>`) from the root.

```bash
pnpm dev               # Turbopack at http://localhost:3000
pnpm build             # Production build with webpack
pnpm lint              # ESLint, lint:fix to autofix
pnpm format:check      # Prettier, format to write
pnpm test:run          # Vitest and script tests, pnpm test for watch mode
pnpm test:coverage     # Vitest coverage
pnpm exec vitest run src/__tests__/settlement.test.ts   # Add -t "name" for one test
pnpm migrate:status    # migrate-mongo also supports migrate:create, migrate:up and migrate:down
pnpm exec tsc --noEmit
```

## Hard rules

### Data and authorization

- Actions return `ActionResult<T>` ([src/actions/types.ts](src/actions/types.ts)); never throw across the
  action boundary; error `code` from `ErrorCodes` (frontend maps codes to i18n messages).
- `await dbConnect()` before any DB access. There is **no RLS** — every action touching trip data must call
  `getTripMembership(userId, tripIdOrCode)` ([src/lib/permissions.ts](src/lib/permissions.ts)) itself.
- No FK/storage cascade: deleting a trip manually deletes expenses + itinerary days; R2 blob deletes are
  best-effort (log, never fail the user action).
- Existing Web actions accept ObjectId strings or `hash_code` (`[a-z0-9]{6,10}`). Preserve those
  contracts; `/api/public/*` accepts hash_code only, and native `/api/v2` accepts member ObjectIds only.
- NEVER add session checks to [src/app/api/public/](src/app/api/public) — unauthenticated by design.
- NEVER return receipt attachments on public routes (`toExpenseDto(..., { attachments: false })`);
  receipts live in the private bucket only, avatars in the public one.
- Album photos (`photos/<tripId>/`): the display `<uuid>.jpg` **carries live GPS EXIF by design**
  (see [FEATURES.md](docs/FEATURES.md)). The public album route (`/api/public/album/[code]`, keyed by
  `Trip.albumShareCode`) may sign only the sanitized `<uuid>_p.jpg` (APP1 stripped by
  [jpegSanitize.ts](src/lib/jpegSanitize.ts), produced by [photoSanitize.ts](src/lib/photoSanitize.ts))
  and `<uuid>_t.webp` — **never** the `.jpg`; and `PublicAlbumPhoto`/`toPublicAlbumPhotoDto` must never
  carry `location`/`place`/`exif`/`key`/uploader/`trip_id` (it's an independent DTO type, not the member
  DTO with `omit`). Public album page = pure photo board (photos + caption + date + trip name, no map/place).
- `MONGODB_URI` never gets `NEXT_PUBLIC_`; the only `NEXT_PUBLIC_` env is the VAPID public key.

### Build and PWA

- `pnpm build` must stay `next build --webpack` — Turbopack **silently** skips Serwist (no sw.js). Never revert.
- Vercel uses Root Directory `apps/web` with outside-root files included for shared contracts.
  Preserve cron routes in `vercel.json`. Local migrations do not update remote environments.
- NEVER read/edit/lint `public/sw.js` (gitignored build artifact) — edit [src/sw.ts](src/sw.ts).
  Verify PWA/SW behavior with `pnpm build && pnpm start`; the SW is disabled in `pnpm dev`.
- The SW must NOT cache server-action POSTs or `/api/*` mutations.
- Bump `PERSIST_BUSTER` ([src/lib/queryPersister.ts](src/lib/queryPersister.ts)) when the persisted query
  cache shape/keys change.

### Internationalization

- New user-facing strings go to **all four** catalogs (`en`, `zh`, `zh-CN`, `jp`) in
  [src/i18n/messages/](src/i18n/messages). Verify: `grep -l "<key>" src/i18n/messages/*.json` → 4 files.
- URLs carry **no locale prefix** (no `[locale]` segment); UI locale = `NEXT_LOCALE` cookie read server-side.
  No i18n middleware — [src/proxy.ts](src/proxy.ts) does auth redirects only.

### Other safeguards

- NEVER hand-edit `public/geo/countries.geojson` (generated) or read `pnpm-lock.yaml` / catalog JSONs whole.
- Leaflet is client-only: `dynamic(..., { ssr: false })`; keep `.leaflet-container { isolation: isolate; }`
  in [globals.css](src/app/globals.css).
- Public map API returns coords / localized place names / **year only** — never trip names, ids, full dates.
- Reshaping a stored field → write a migrate-mongo migration (idempotent + `down`) first; no lingering
  read-side `newField ?? legacyField` fallbacks. Other environments need `pnpm migrate:up` — say so.
- Existing code that "looks like a bug" may be deliberate — check the relevant section in
  [docs/archive/claude/ARCH-NOTES.md](docs/archive/claude/ARCH-NOTES.md) and Git history before "fixing" it.

## Read-before-touching map

| Touching…                                                                   | Read first                                                                                                     |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Server actions, models, auth, permissions                                   | [docs/archive/claude/ARCH-NOTES.md](docs/archive/claude/ARCH-NOTES.md) §Server Actions / §Auth / §tripIdOrCode |
| Schema / migrations                                                         | ARCH-NOTES §Schema + [docs/archive/details/MIGRATIONS.md](docs/archive/details/MIGRATIONS.md)                  |
| Receipts, avatars, uploads (R2)                                             | ARCH-NOTES §R2 blob 儲存                                                                                       |
| Offline / service worker / query persistence                                | ARCH-NOTES §離線 PWA                                                                                           |
| Notifications / web push / email                                            | ARCH-NOTES §Web Push                                                                                           |
| Trip tabs / trip-space routes (`/trips/[id]` = itinerary, **not** expenses) | ARCH-NOTES §行程空間分頁                                                                                       |
| Map pages & public map share                                                | ARCH-NOTES §旅遊地圖                                                                                           |
| i18n / locale switching                                                     | ARCH-NOTES §國際化                                                                                             |
| Settlement / payments math                                                  | ARCH-NOTES §結算 + [src/lib/settlement.ts](src/lib/settlement.ts)                                              |

## Working protocol (read before non-trivial tasks)

- Follow [docs/archive/claude/WORKFLOW.md](docs/archive/claude/WORKFLOW.md) for scope, synchronized contracts,
  risk-based verification, and completion reporting.
- Read only the relevant section of [docs/archive/claude/ARCH-NOTES.md](docs/archive/claude/ARCH-NOTES.md).
- Keep concise, confirmed recurring lessons in [docs/archive/claude/LESSONS.md](docs/archive/claude/LESSONS.md).

## Conventions

- Path aliases `@/*` → `src/*` (plus `@/components`, `@/hooks`, `@/lib`, `@/types`, `@/constants`, `@/services`).
- Validate action inputs with Zod schemas in [src/lib/validation.ts](src/lib/validation.ts).
- Use route/API-path builders in [src/constants/routes.ts](src/constants/routes.ts); no hardcoded strings.
- Avoid N+1: members/splits are embedded, one `populate`, ID resolution folded into the membership check —
  keep new DB access in that spirit.
- Tests: Vitest + jsdom + Testing Library, `globals: true`; setup in [vitest.setup.ts](vitest.setup.ts).
