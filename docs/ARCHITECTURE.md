# Fashion Saavy — Architecture

> Authoritative for **how the system is built**. Product scope is in [PRODUCT.md](PRODUCT.md), experience in [UX.md](UX.md), the questionnaire in [ONBOARDING.md](ONBOARDING.md) and visual identity in [VISUAL.md](VISUAL.md). This document describes the *intended* architecture. As of the foundation stage, no application code exists yet. Update this document whenever the implementation deliberately departs from it.

## 1. Architectural stance

- **A native cross-platform mobile app plus one API server.** Fashion Saavy ships as a React Native + Expo app for **Android and iOS**. It talks to a single backend deployable over a versioned HTTP API. There is no web or PWA client.
- **The backend is a modular monolith.** It is one server with strict internal module boundaries. A module is only extracted into a separate service when there is a measured reason (independent scaling, a different runtime, or a different release cadence), never ahead of time.
- **The server is the source of truth.** Persistence, authorization, AI calls and every product invariant are enforced on the server. The mobile client presents data and captures input. It never holds secrets or enforces business rules on its own.
- **Native capabilities are first-class.** Camera, photo library, permissions, secure storage and on-device vision use native modules, not web fallbacks.
- **Confirmed user data is authoritative.** This is enforced in the data model and domain logic, not only in the UI.
- **Try-On is isolated.** The core loop must build, test and ship without it.

## 2. Technology stack

### Mobile client

| Concern | Choice | Rationale |
|---|---|---|
| Platform | **React Native + Expo**, Android and iOS | One TypeScript codebase for both platforms, with native camera, media and device APIs. Expo's managed tooling keeps native configuration declarative. |
| Native workflow | **Expo development builds** with Continuous Native Generation (`ios/` and `android/` are generated, not committed) | Try-On and camera work need native modules that Expo Go can't load. Native config lives in `app.config.ts` and config plugins. |
| Navigation | **Expo Router** | File-based routes, with typed routes, deep links and native stack/tab navigators. |
| Server state | **TanStack Query** | Caching, retries, polling of async jobs (garment extraction) and optimistic feedback, with no hand-rolled global store. |
| Local state | React state/context. A small store only if a real cross-screen need appears | Avoids speculative state infrastructure. |
| UI | React Native primitives + a **project-owned component set and design tokens** ([VISUAL.md](VISUAL.md)), **Reanimated** for motion, **expo-image** for images | A distinctive, fashion-forward identity. Avoids generic component kits that look like SaaS dashboards. expo-image provides disk caching for the image-heavy UI. |
| Media capture | **expo-image-picker** (camera + library) and **expo-image-manipulator** (resize/compress before upload) | Covers garment capture with the least native surface. |
| Secure storage | **expo-secure-store** | Session tokens stored in Keychain / Keystore. |
| Try-On | **react-native-vision-camera** (frame processors) + on-device pose estimation + **react-native-skia** overlay | Real-time camera frames processed on the device, with GPU-rendered overlays. The pose library is chosen by a spike (§9). |

### Backend

| Concern | Choice | Rationale |
|---|---|---|
| Runtime / language | **Node.js LTS**, TypeScript (strict) | The same language as the client, with shared contracts. |
| HTTP framework | **Hono** | Small, TypeScript-first and standards-based, with first-class Zod validation. A plain JSON API needs nothing heavier. |
| Database | **PostgreSQL** | The data is relational (users → garments → outfits → feedback), so we need constraints and transactions. JSONB covers the evolving garment-attribute and context shapes. Postgres can also back the job queue. **Interim (implemented):** development and tests run PGlite, the PostgreSQL engine embedded in the Node process (on disk in development, in memory in tests). A driver for a hosted Postgres server is not built yet, and the server refuses to start in production. |
| Data access | **Drizzle ORM** + SQL migrations | Typed and close to SQL, with explicit, reviewable migrations. |
| Validation / contracts | **Zod**, shared through a contracts package | One schema each for request/response DTOs, AI output and config, validated on both sides of the wire. |
| Media storage | **S3-compatible object storage** (private) | Garment images are large and private. Uploads and downloads use short-lived signed URLs. The vendor is chosen at deployment time. **Interim (implemented):** a private local-disk adapter behind the same signed-URL interface, served by the API's `/v1/uploads/:token` and `/v1/files/:token` capability routes. |
| Image processing | **sharp** | Normalization, resizing, EXIF/GPS stripping, derivatives. |
| Background removal | A self-hosted **open-source model** with a commercial-friendly licence (MIT or Apache) | Garment cutouts for the outfit collage, later reused by Try-On (§10). No paid API and no on-device segmentation. The model is an open decision. **Not built yet.** |
| Background jobs | **pg-boss** | Handles background removal, AI extraction and saved-outfit expiry, with no Redis. **Not installed yet**; background removal is the first feature that needs it. |
| Auth | **Better Auth** + its Expo client integration | Self-hosted, with sessions in our Postgres. The token is kept in secure storage on the device. **V1 sign-in is Google, plus Apple on iOS.** The code still uses the earlier email-code method until that is built; see §11. |
| AI (language + vision) | **Anthropic Claude** via the official SDK, behind internal `ai` ports | One provider covers garment attribute extraction (vision) and outfit composition/rationale, with structured output. Models are set in config, and the port allows a provider swap. **Implemented for garment suggestions:** Anthropic or Google Gemini (official `@google/genai` SDK, approved October 2026), chosen by `AI_PROVIDER`; see §7. |

### Shared tooling

| Concern | Choice |
|---|---|
| Repository | **pnpm workspaces** monorepo (see §3) |
| Editor | **VS Code** is the primary environment. Android Studio is used only for the Android SDK and emulator. Xcode (macOS only) is needed for the iOS simulator and local iOS builds. |
| Builds & distribution | **EAS Build / Submit** for store builds, especially iOS from non-macOS machines. **EAS Update** for JS-only over-the-air fixes. *(Approved; build and release setup is deferred until it is needed.)* |
| Testing | Server: **Vitest** against real Postgres in Docker. Mobile: **Jest (jest-expo) + React Native Testing Library**. E2E: **Maestro** on Android emulator and iOS simulator/device. |
| Quality | TypeScript strict, checked per package with `tsc --noEmit`; workspace packages are consumed as TypeScript source (no build step). ESLint and Prettier are planned but not yet configured. |
| Local services | None needed yet (PGlite and local-disk storage, see above). Docker Compose for Postgres and an S3-compatible store once those adapters exist. |
| Hosting | API: any container host + managed Postgres + S3-compatible storage. App: Google Play and the Apple App Store. |

## 3. Application structure (planned)

Folders are created **only when the code that needs them is written**.

```text
apps/
  mobile/                 Expo app (Android + iOS)
    app/                  Expo Router routes — thin screens; delegate to features
    src/
      features/           onboarding, wardrobe, stylist, saved-outfits, inspiration, profile, try-on
      api/                HTTP client, auth token handling, TanStack Query hooks per resource
      ui/                 design tokens and components (no business logic)
      platform/           permissions, secure storage, media capture/upload, config
  server/                 API server (single deployable)
    src/
      http/               Hono routes, auth middleware, error mapping — thin; delegate to modules
      modules/
        identity/         users, sessions, account deletion
        style-profile/    questionnaire, profile versions, summary
        wardrobe/         garments, attributes, garment images, cutouts
        stylist/          outfit generation, refinement, rationale
        feedback/         feedback events, preference signals
        saved-outfits/    saving, expiry, extension
        inspiration/      case studies (seeded from content files), personalized Home feed
      platform/           db, storage, ai, jobs, auth, config, logging — infrastructure adapters
      jobs/               pg-boss worker entry (same codebase, may run as a separate process)
packages/
  contracts/              Zod request/response schemas, shared enums and API types — no logic, no I/O
```

**Expo Router route groups (indicative)**

```text
app/
  (auth)/          sign-in, age step
  (onboarding)/    questionnaire → Style Profile reveal → first garments
  (tabs)/          home · wardrobe · stylist · profile  — the four primary destinations
  outfit/[id]      outfit view, refinement, feedback, save
  try-on/[outfitId]  modal presentation, launched only from an outfit
```

A root layout routes the user to `(auth)`, `(onboarding)` or `(tabs)` depending on session and profile state. Try-On is never a tab.

**Server modules** expose a small public API (an `index.ts` of use-cases, queries and types), with `domain/` (pure rules), `application/` (use-cases) and `infrastructure/` (repositories and adapters).

**Rules**

- `http/` and the job worker import only module public APIs. Business rules never live in route handlers.
- Server modules never import another module's internals or write to its tables. Cross-module reads go through public queries (for example, `stylist` reads `wardrobe.listConfirmedGarments(userId)` and `feedback.getPreferenceSignals(userId)`).
- Only `platform/` (on either side) touches vendor SDKs and native modules. The exception is Try-On, which owns its camera/vision dependencies inside its feature folder so it stays removable.
- `apps/mobile` and `apps/server` never import each other. They share **only** `packages/contracts`.
- Mobile `features/` don't import each other's internals. Shared UI goes in `ui/` and shared data access in `api/`.

## 4. Mobile client / backend boundary

- **The server owns** persistence, authorization, AI calls, media signing, scheduling (saved-outfit expiry) and every product invariant in §14. AI keys, storage credentials and database access never reach the device.
- **The mobile client owns** presentation, navigation, local interaction state, optimistic UI, media capture and pre-upload compression, permission prompts, the outfit collage layout, and the whole Try-On runtime.
- **State ownership:** server data lives in the TanStack Query cache, keyed per resource and invalidated after mutations. It is never copied into a separate global store. Ephemeral UI state (form drafts, the Stylist request being composed, refinement locks before submission) stays local to the screen or feature.
- The client may mirror server validation through the shared contracts for fast feedback, but the server re-validates everything.
- **Anything bundled in the app is public.** `EXPO_PUBLIC_*` variables and the JS bundle can be extracted from the binary, so only non-secret config (such as the API base URL) goes there.
- Long AI operations return a job or outfit ID straight away. The client polls status through TanStack Query, and responses are never held open indefinitely. No WebSockets in V1.
- **Connectivity:** the app requires a connection for the core loop. Cached query data may be shown while refreshing. Offline-first sync is not a V1 requirement.

## 5. Domain boundaries

| Module | Owns | Key invariants |
|---|---|---|
| identity | user, session, account, age confirmation | No account exists without a passed 18+ check (§11). Account deletion removes all user data and media. |
| style-profile | questionnaire responses, profile versions, summary | Profiles are **versioned**. Retaking the questionnaire creates a new active version and does not mutate the old one. Feedback never rewrites the profile. |
| wardrobe | garments, garment images, attributes, cutouts | Each attribute records its **source** (`ai` or `user`). AI never overwrites a user-confirmed value. Only **confirmed** garments are eligible for styling. Only categories and types in the V1 taxonomy ([PRODUCT.md](PRODUCT.md#garment-taxonomy-v1)), and a type must belong to its category. A garment may lack a category only while its tags are unconfirmed. Length applies only to Tops and One-pieces. `fits` defaults to true. |
| stylist | outfit requests, outfits, outfit items, revisions | Every outfit item must reference a confirmed garment **owned by the requesting user**. Every outfit satisfies the composition rule in PRODUCT.md. Refinement creates a new revision and preserves locked items. |
| feedback | feedback events, derived preference and last-worn signals | Feedback is stored as append-only events (§6), including rating changes and undos. Signals are derived from them, and **Worn** carries the strongest weight. At most one active Worn per outfit per day. |
| saved-outfits | saved outfit records | `expires_at` defaults to saved + 30 days. Extension is capped at saved + 45 days. "Expiring soon" (within about 7 days) is derived from `expires_at`; nothing is sent. Expired saves are removed. |
| inspiration | case studies, content tags | Read-only for users. Content is authored as structured files in the repo and seeded into the database; there is no admin panel. Personalization is done by matching content tags to the style profile. |
| try-on *(mobile only)* | an ephemeral on-device session | No persistence and no server module. It only reads outfit garment assets (§9). |

## 6. Data architecture

PostgreSQL is the system of record. Every user-owned table carries `user_id`. The main entities (indicative, not a schema):

- `users` (including `age_confirmed_at`; never a date of birth), `sessions` (auth)
- `style_profile_versions`: questionnaire answers (JSONB), style name and description (AI or template), `is_active`, `created_at`
- `garments`: `category` (`top` | `bottom` | `one-piece` | `layer` | `drape`; null only while `tags_confirmed` is false), `type` (nullable; a value from that category's list, including `other`), status (`draft` | `confirmed` | `archived`), `tags_confirmed` (false until the user saves the tags), attributes (JSONB with per-field `value` + `source`: style, primary and secondary colour, pattern, fit, length, fabric, fabric weight, formality 1–5, occasions), `fit_note` (nullable, meaning it fits). The value lists live in `packages/contracts` (`garments.ts`, `occasions.ts`), and the database checks the category, type and null-category rules.
- `garment_images`: storage key, derivatives (display, thumbnail), `cutout_key` (nullable), `cutout_status` (`pending` | `done` | `failed` | `use-original`, the last meaning the user chose the original photo), dimensions
- `outfits`, `outfit_revisions`, `outfit_items` (revision → garment, slot, locked); request context (JSONB); rationale
- `feedback_events`: outfit revision, type (`love` | `okay` | `not_for_me` | `worn` | `worn_undone`), `worn_on` (date, for Worn and its undo), reasons (fixed codes, only for `not_for_me`), timestamp
- `saved_outfits`: outfit revision, `saved_at`, `expires_at`
- `inspiration_items`: content, images, style tags

Notes:

- **Reading feedback events:** the latest rating event is a revision's current rating. A Worn is active for an outfit and date unless a later `worn_undone` cancels it. A garment's last-worn date comes from the active Worn events of outfits containing it. `feedback` owns these derived signals, and other modules read them through its public queries.
- **Taxonomy migration** (`0003_garment_taxonomy`): `top`, `bottom` and `layer` are kept, and `dress` becomes `one-piece`. `ethnic` has no automatic mapping, so those garments get no category and `style: indian`. Old free-text colour, pattern and material are mapped only where the V1 value is obvious (`gray` → `grey`, `plain` → `solid`, any other pattern → `print`, polyester, nylon or acrylic → `synthetic`) and dropped otherwise. The occasions `college`, `festive` and `weekend` become `college-day`, `festival` and `hangout`, and the rest are dropped. Every existing garment starts with `tags_confirmed` false so the user reviews it, and stored suggestion results are retired because they used the old lists. Existing photos get `cutout_status` `pending`.
- Garments referenced by past outfits are **archived**, not hard-deleted, so outfit history stays intact. Account deletion is the exception and removes everything.
- Garment attributes are JSONB, validated by Zod schemas versioned in code, so the taxonomy can evolve without constant migrations. Attributes used for filtering are promoted to columns or indexes once a real query needs them.
- Schema changes happen only through committed migrations.
- On the device, only the session token (secure store), the TanStack Query cache and the expo-image disk cache are persisted. No user data is stored in plain AsyncStorage beyond non-sensitive UI preferences.

## 7. AI integration boundary

All model access is **server-side only**, through `apps/server/src/platform/ai`. It exposes task-shaped ports rather than a generic "chat" API:

- `extractGarmentAttributes(image) → ProposedAttributes`
- `composeOutfit(StylistContext) → OutfitProposal` (garment IDs + slots + rationale)
- `refineOutfit(StylistContext, currentRevision, instruction, lockedItems) → OutfitProposal`
- `summarizeStyleProfile(answers) → { styleName, description }`. The rest of the summary is derived without AI, and a template is the fallback ([ONBOARDING.md](ONBOARDING.md#style-profile-summary)).

**Implemented:** garment extraction only, as on-request suggestions while adding a garment. It's off unless `AI_PROVIDER` is `gemini` (default model `gemini-3.5-flash-lite`) or `anthropic` (default `claude-haiku-5-5`).
- The pieces:
  - `platform/ai` holds the port, the versioned prompt and one adapter per provider. Both use structured output, low thinking effort, a total timeout that includes the retry, one SDK retry for transient errors only and no model fallback, and both validate the answer with the same proposal schema.
  - The prompt is `garment-attributes.v2` (the V1 taxonomy and attributes).
  - The Gemini adapter uses the Interactions API with `store: false`. Its schema stays inside the JSON Schema subset Google documents, so a missing value in any fixed list is the enum value "unknown", mapped back to null, and formality is a nullable integer whose range the prompt states.
  - `GET /v1/garment-suggestions/availability` tells the app whether suggestions are on and which company processes the photo, so the app names it before anything is sent.
  - `wardrobe` owns `suggestAttributes` and the rules turning a proposal into suggestions: low-confidence values are dropped, a type is kept only with a confident category it belongs to, length only for Tops and One-pieces, a second colour only when it differs from a known main colour, fabric only when certain, and the result is validated against the shared contract.
- **Approved deviation from rule 7 below:** extraction runs synchronously on `POST /v1/garment-images/:imageId/suggestions` instead of as a pg-boss job. pg-boss isn't installed, and one photo takes seconds. The request is bounded by the timeout.
- Each attempt is recorded in `garment_suggestion_requests`. That table serves as the stored result (a photo is read once), the in-flight lock against repeated taps, the per-user hourly and daily limit, and the cost log.
- A per-process cap turns excess calls away rather than queueing them. Revisit this if extraction moves to background jobs.
- Suggestions are never written to garments. Values the user saves are user-sourced.

**Rules**

1. **The model proposes and the domain validates.** Every AI output is parsed with Zod. In stylist output, any garment ID that isn't in the user's confirmed wardrobe, or a locked item that changed, is rejected and retried or reported. Hallucinated garments must never reach the user.
2. **Deterministic first, generative second.** The stylist module assembles a bounded `StylistContext` (profile summary, the relevant confirmed garments as compact structured attributes, request context, an optional inspiration reference, and summarized preference and last-worn signals). It applies hard filters (ownership, confirmed status, user-specified constraints) before calling the model.
3. **Learning is contextual, not training.** Feedback influences recommendations through the preference signals included in the context and through candidate ranking. No model fine-tuning is done on user data.
4. **AI output is advisory.** Extracted attributes are stored as `source: ai` and stay as proposals until the user confirms them.
5. **User text is untrusted.** Free-text requests are passed as data, never as instructions that can override system rules. Model outputs cannot trigger writes outside the calling use-case.
6. **The provider stays behind the port.** Model IDs, timeouts and retry policy come from config. Prompts are versioned in code next to their port. Calls are logged with latency, token and cost metadata, but without image bytes or personal free text.
7. **Cost and abuse controls.** Requests are rate-limited per user, and garment extraction runs as an async job.
8. **No AI on the device.** The mobile app never calls an AI provider directly. On-device pose estimation for Try-On is computer vision, not a generative AI integration.

## 8. API boundaries

- **One versioned REST/JSON API** over HTTPS (`/v1/...`), served by `apps/server`. It is the only way the mobile app reaches the backend. The only exception is direct object-storage transfers using signed URLs the API issues.
- Request and response shapes are defined in `packages/contracts`. The server validates input with Zod, resolves the session, and passes `userId` explicitly into use-cases. The mobile `api/` layer parses responses with the same schemas.
- **Backward compatibility is mandatory.** Installed app versions stay in use for months, so changes within `/v1` are additive only. A breaking change requires `/v2` or a deliberate minimum-app-version gate, where the API answers outdated clients with an "update required" response that the app handles.
- Errors use one consistent envelope (a code plus a safe message). Raw provider or database errors are never returned.
- No public partner API and no webhooks in V1.

## 9. Try-On / vision boundary

- Try-On lives in `apps/mobile/src/features/try-on`, reached through a single modal route launched from an outfit. No other feature imports it. Removing the feature folder, its route and its native dependencies must leave the app building and the core loop working.
- **Native and on-device:** react-native-vision-camera frame processors → pose landmark estimation → identify the body region per garment slot → transform and warp the garment's cutout → render the overlay with Skia → track continuously.
- **Pose estimation library:** to be selected by a time-boxed spike, comparing MediaPipe Pose Landmarker and Google ML Kit Pose Detection on both platforms. The criteria are cross-platform parity, frame rate on mid- and low-range Android devices, and integration effort with Expo config plugins. Platform-exclusive body tracking (such as ARKit) is avoided so Android and iOS behave the same.
- **Input contract (read-only):** an outfit revision's garments, each with its category and cutout URL. Try-On writes nothing itself. Feedback recorded from the Try-On screen goes through the same feedback API as every other screen.
- **Privacy:** camera frames and landmarks are processed in memory on the device. They are never uploaded or stored.
- **Assets:** Try-On reuses the garment cutouts the wardrobe pipeline already produces (§10). It has no asset generation of its own.
- **Availability:** the app checks camera permission and device capability at runtime. If Try-On is unsupported or denied, it is hidden or explained, and the core loop is unaffected.

## 10. Image & media handling

- **Capture:** expo-image-picker (camera or library). Camera and photo-library permissions are requested in context, never during onboarding, with purpose strings declared in app config. If permission is denied, the app explains why it's needed and links to system settings.
- **Pre-upload:** the client resizes and compresses with expo-image-manipulator to keep cellular uploads small. The client must not be trusted for sanitization.
- **Upload:** `POST /v1/garment-images` returns an upload ticket shaped like an S3 presigned POST (`url`, `fields`, `fileField`, size and type limits). The app sends `multipart/form-data` there, then creates or updates a garment that references the returned image id. With the local-disk adapter, the API processes the photo during the upload. With S3, processing must start when the upload completes, because the user reviews the cutout before saving. Photos are stored under `users/{userId}/garment-images/{imageId}/`, and only re-encoded derivatives are kept (no originals, no EXIF).
- **Server processing:** validate type and size → strip EXIF (including GPS) → normalize orientation and format → generate display and thumbnail derivatives → background removal, alongside AI extraction.
- **Background removal (planned):** an async pg-boss job owned by `wardrobe`. It works on the display derivative and stores a cutout with transparency. The client polls its status. If it fails, or the user chooses the original photo, the garment is shown as a photo card; saving is never blocked. The garment API returns `cutoutImageUrl` only when the status is `done`. Storage keys and the file route accept only JPEG today, so a cutout with transparency (PNG or WebP) needs both widened. Under load, this job is the first candidate for a separate media/vision worker (§13).
- **Outfit collage:** the device lays out the cutouts from fixed slot positions ([UX.md](UX.md#outfit-experience)). The server never renders or stores an outfit image.
- **Reads:** the bucket is private and images are served through short-lived signed URLs. Signed URLs change, so expo-image caching must be keyed by the stable image ID, not by the URL.
- Only processed derivatives are sent to the AI provider, never originals with metadata. Garment suggestions send a 1024 px re-encoded copy of the display derivative, only when the user asks (§7).
- Asking for suggestions uploads the photo before the garment is saved, and cutout review will do so for every photo. A photo the user then abandons stays in storage unattached; cleaning these up is not built yet and is needed before cutout review ships.
- Account or garment deletion removes the stored objects (garment deletion only applies when the garment isn't referenced. Otherwise it is archived, per §6).

## 11. Authentication & authorization

- **Better Auth** on the server (`modules/identity`, mounted at `/v1/auth/*`), with users, sessions and rate-limit counters in Postgres.
- **V1 sign-in (decided, not built yet):** Google on both platforms and Sign in with Apple on iOS. No other method.
  - How the app obtains the provider's sign-in result (native modules or a browser) is an open decision.
  - Apps that offer Sign in with Apple must revoke the user's Apple tokens when the account is deleted, so the account-deletion use-case has to cover this.
- **Age check (decided, not built yet):** the server enforces it, and the client only collects the date.
  - A first-time sign-in without a passed age check creates no user, session or other record. The server answers that the age step is required, and the app asks for the birthday and completes sign-up.
  - The server calculates the age from the submitted date. If the user is 18 or over, it creates the account with `age_confirmed_at`. Otherwise it refuses and creates nothing.
  - The date of birth is never stored or logged.
- **Implemented today, to be replaced by the above:** passwordless email codes (email-OTP plugin). Once Google and Apple sign-in work, remove this method together with its email delivery, Resend configuration and pending-code data.
  - Codes are 6 digits, expire after 5 minutes, allow 3 wrong attempts and are deleted on use. Only a hash is stored (`storeOTP: 'hashed'`). Requesting a new code replaces the old one.
  - A code request gets the same response for known and unknown addresses. An account is created on the first successful verification.
  - Rate limits: 3 code requests and 10 verifications per minute per client IP, stored in the database. The API overwrites the IP header Better Auth reads with the connection's address, so clients can't choose their bucket. Behind a reverse proxy, configure its trusted address instead (`advanced.ipAddress.trustedProxies`).
- **Sessions (any sign-in method)** last 30 days, are extended when used within their last day, and are revoked server-side on sign-out. User ids are Postgres-generated UUIDs, matching `owner_id` columns.
- Better Auth's `baseURL` is not set: the origin is taken from each request, which keeps LAN development working. Set it before using redirect-based flows (social sign-in, magic links).
- **Email delivery** (used only by email codes) goes through an `EmailSender` adapter (`platform/email`), chosen explicitly with `EMAIL_PROVIDER` (no default):
  - `resend`: the official Resend Node SDK (`RESEND_API_KEY`, `AUTH_EMAIL_FROM`; server-only). A send counts only when Resend accepts it and returns an id.
  - `dev-outbox`: a local file under the data directory, never delivered. Config refuses it in production, and also refuses Resend's shared test sender (`onboarding@resend.dev`) there.
  - Delivery is awaited. Better Auth answers success even when the delivery callback fails, so the API replaces that answer with a generic 503 (`CODE_DELIVERY_FAILED`). Known and unknown addresses take the same path, so this reveals nothing about accounts. A failed Resend send never falls back to the outbox.
  - A failed send is logged as one structured line: masked address, provider, a sanitized error category and the HTTP status. Never the code, the email body, the key or the provider's response text, which can quote the recipient. For that reason the Resend SDK's own error logging is turned off on the adapter's client.
- **Mobile:** Better Auth's Expo plugin keeps the session cookie (and a cached copy of the session) in **expo-secure-store**: Keychain on iOS, Keystore on Android. The app sends it with every API request, and it never goes to AsyncStorage or logs. A session is restored on launch and re-checked with the server. A 401 from the API returns the app to sign-in. Each signed-in user gets a fresh query cache, so nothing from a previous user is shown.
- Auth endpoints return Better Auth's error format (`{ code, message }`), not the API envelope.
- Redirect-based sign-in flows use the app's registered deep-link scheme.
- **Development data from before sign-in existed** is left untouched. It is owned by development ids that belong to no user, so no signed-in account can see it, and it is never reassigned to a real user. For the same reason `garments.owner_id` has no foreign key to `user.id` yet. Adding one requires deleting or quarantining those rows first, as a deliberate, tested migration.
- **Authorization is ownership-based.** Every repository method takes `userId` and scopes its queries by it, and there is no unscoped data access path for user-owned data. Cross-user access attempts return "not found".
- There are no roles in V1. Inspiration content is authored in the repo, so it needs no authoring access.
- Account deletion is a first-class use-case, available inside the app. It is required by app-store policies and by personal-data obligations, including India's DPDP Act.

## 12. External service boundaries

| Service | Used by | Boundary |
|---|---|---|
| AI providers (Anthropic, Google Gemini) | `server/platform/ai` | Task ports, Zod-validated output, timeouts, retries, rate limits |
| Object storage | `server/platform/storage`; the device only through signed URLs | Private bucket, per-user prefixes |
| Google and Apple sign-in | `server/modules/identity` (through Better Auth); `mobile/src/auth` | Identity only. The server verifies the provider's response before creating a session (§11). |
| Email (Resend) | `server/platform/email` | Only for the interim email codes; removed with them (§11) |
| Pose estimation SDK | `mobile/features/try-on` | On-device only. Chosen by spike (§9). |
| EAS (Build/Submit/Update) | Build and release pipeline, not runtime | Approved; not yet configured |
| App Store / Google Play | Distribution | Store policies apply (account deletion, permission purpose strings, privacy disclosures) |

Each vendor sits behind one adapter. Domain code never imports vendor SDKs.

## 13. Scalability & release approach

- The API is stateless and scales horizontally. Sessions and jobs live in Postgres, and media lives in object storage. The pg-boss worker can run in the same process at first and as its own process later, from the same codebase.
- **The main bottleneck is AI latency and cost**, not request throughput. We address it with async jobs, bounded contexts (only relevant garments are sent), caching profile summaries, and per-user rate limits.
- Postgres is indexed on `user_id` plus access patterns. Read replicas are added only when they're needed.
- Images use thumbnails and derivatives in lists, client-side disk caching, and a CDN in front of storage once traffic justifies it.
- **Mobile release:** native changes (new native modules, permissions, SDK upgrades) require a new store build. JS-only fixes may ship over the air, but only if they're compatible with the installed runtime version. The API must stay compatible with every supported app version (§8).
- **Extraction order when justified:** (1) the media/vision worker for background removal and extraction, (2) the stylist AI orchestration. Each is extracted only with metrics showing the need.

## 14. Architectural constraints

1. Fashion Saavy is a **native React Native + Expo app for Android and iOS**. No web/PWA client is built or shipped.
2. Stylist outputs may only reference the requesting user's **confirmed** garments.
3. AI never overwrites user-sourced data, and AI is called only from the server.
4. The style profile changes only through a questionnaire (re)take, which creates a new version.
5. Saved outfit retention is 30 days by default, with a hard maximum of 45 days. This is enforced server-side.
6. The wardrobe accepts only the V1 taxonomy. There are no shoes or accessories.
7. Outfits are represented by a collage of the user's garment images, laid out on the device. There is no generated outfit photography pipeline.
8. Try-On has no dependency on, and no write access to, the core features beyond the shared feedback API, and it must be removable without breaking the build.
9. Camera frames never leave the device.
10. No secrets in the mobile app or its bundled config.
11. API changes within a version are backward compatible.
12. No e-commerce, product catalog or affiliate integrations without an explicit product decision.
13. No new deployable services, datastores, queues or native modules without a documented reason in this file.
14. No account is created without a server-side 18+ check, and the date of birth is never stored.
15. An outfit has at most one active Worn per day. This is enforced server-side.
16. V1 sends no notifications: no push, no reminder emails and no notification permission.

## Open architecture decisions

| Decision | Current proposal | Needs |
|---|---|---|
| Pose estimation library for Try-On | MediaPipe vs ML Kit spike | A spike before Try-On work starts |
| Background-removal model | BiRefNet_lite (MIT) in Node through `onnxruntime-node`, with ISNet general-use (Apache-2.0) as the lighter fallback | Approval, after a test on our own garment photos that measures quality, time and memory |
| Sign-in implementation | Native sign-in on the device, with the server verifying the ID token: `expo-apple-authentication` for Apple and `react-native-nitro-google-signin` for Google | Approval of the native modules (a new store build) |
| Developer accounts | Apple Developer Program, Google Play Console | Required before device distribution and store release |
| Hosting | A hosted Postgres driver and the S3 adapter | A hosting choice. Until then, data lives on one development server. |
| App identifiers | `com.fashionsaavy.app` (Android package and iOS bundle ID), used for local development builds only | Confirmation before any store or EAS setup; the identifiers are permanent once published |
