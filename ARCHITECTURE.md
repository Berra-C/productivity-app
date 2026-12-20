# Application Architecture

## Build rule

`assets/js/app.js` is a generated production bundle. Do not edit it directly.

Edit source files under `assets/js/modules/<responsibility>/` or `assets/js/app-main.js`, then run:

```bash
npm run build
npm run check
```

The generated `app.js` is committed so GitHub Pages can serve the application without a Node runtime.

## Runtime organization

Source modules are grouped by responsibility rather than kept in one flat directory:

```text
assets/js/modules/
├── analytics/
├── app/
├── calendar/
├── gamification/
├── sessions/
├── shared/
├── state/
├── sync/
├── tasks/
├── timer/
└── ui/
```

The canonical build order lives only in `scripts/module-manifest.js`. Both the production bundle and validation scripts consume this manifest.

High-level dependency direction:

```text
state / shared
      ↓
repositories + domain services
      ↓
timer / sync / analytics / calendar / gamification
      ↓
deterministic views + UI infrastructure
      ↓
app-main.js composition root
      ↓
cloud-sync.js transport/account UI
```

`assets/js/app.js` remains one generated self-contained production bundle for GitHub Pages.

## Dependency direction

Domain modules must not depend on DOM rendering or page-specific UI.

`app-main.js` may compose modules and provide UI callbacks, but timer/state/session modules should remain testable without the page DOM.

## Persistence and recovery

- IndexedDB is the primary local snapshot store. A small LocalStorage cache (up to 1,000,000 characters per state snapshot) and emergency copies may still be maintained; their success is not the durable-write acknowledgement.
- Local snapshots, recovery keys and cloud sync metadata are scoped by account or guest. Legacy V97 snapshots with no verified owner stay in a separate recovery area until explicitly imported into the correct account.
- The recovery store compares the last known payload and writes within a single IndexedDB transaction. A stale tab saves its candidate as a separate conflict copy rather than replacing the primary. BroadcastChannel informs other tabs of committed changes.
- StateWriter acknowledges a durable save only after the IndexedDB transaction completes. Failed writes are surfaced and block unsafe synchronization. A browser/process crash before commit can still lose in-memory work.
- Recovery points include seven rotating daily slots plus pre-operation and conflict snapshots. They are device-local, not independent backups; exported JSON and verified cloud copies remain important.
- Work duration is derived from recorded `workIntervals` where available. Legacy daily totals are retained where detailed records are incomplete. Explicit timing edits and deletion tombstones are distinguished from unexplained data loss. Badges and collection items are deduplicated by stable keys.

## Architecture freeze

As of v92, the major modular-refactor phase is frozen. New source modules must:
- live in an approved responsibility folder,
- be registered in `scripts/module-manifest.js`,
- respect the dependency direction,
- pass `modules:check` and the full release gate.

Further module extraction should happen only when a concrete feature or reliability boundary benefits from it; reducing `app-main.js` line count is no longer a goal by itself.

The next phase is product/UX work, starting with the Task → Focus productivity loop and rule-based insights.

## Repository organization

```text
scripts/
├── build-app.js
├── module-manifest.js
├── checks/      # automated regression and release checks
└── fixtures/    # shared test doubles (not production code)
```

`npm run check` is the release gate. `npm run safety:check` runs the three safety suites (storage, data integrity, server sync) through one entry point, `scripts/checks/check-safety.js`. Each suite has its own process so browser/IndexedDB and server mocks cannot leak across tests. The syntax check traverses nested script directories. Node.js 22+ is required; Chromium is required for browser checks. Local change notes, deployment notes and test-output files are not part of the published source tree.

## View layer rule

View modules build deterministic HTML or layout data and do not attach event listeners.
`app-main.js` owns DOM insertion, event binding, modal behavior, scrolling and browser side effects.

## Startup ordering invariant

Runtime module aliases must be initialized before repositories or application state consume them.

`npm run check` validates generated-bundle freshness, JavaScript syntax, declaration order, and production startup execution through `AppStorageRepository` initialization. This prevents lexical TDZ regressions such as accessing `StatePersistence` before its `const` initialization.

## Modal infrastructure rule

Modal focus trapping, Escape/backdrop cancellation, listener cleanup, button-state restoration and reusable dialog lifecycles live in `modal-service.js`. Feature code should call the service through thin wrappers instead of implementing its own Promise/listener cleanup loop.


## Domain mutation rule

Session, task, event and recurrence mutation rules live in dedicated services. `app-main.js` may coordinate dialogs, toasts, undo presentation, gamification side effects and renders, but should not duplicate series/date mutation algorithms.

## Domain regression gate

`npm run domain:check` validates recurrence, session, task and event mutation behavior independently from the DOM. It is part of the standard `npm run check` release gate.

## Reliability boundary

State migration, IndexedDB recovery storage, startup recovery sequencing, destructive-sync risk calculation and device-local timer preservation are independent reliability modules.

The composition layer supplies UI callbacks; reliability modules own deterministic data rules. `npm run reliability:check` independently verifies migration, recovery sequencing, destructive-sync thresholds and active-timer preservation.

## Cloud synchronization boundary

`sync-controller.js` owns sync decisions: initial merge/adoption, remote-newer handling, dirty-local pushes, 409 conflict recovery and destructive-replacement protection. `cloud-sync.js` owns transport, custom account/session authentication, device management, status rendering and scoped sync metadata. The Edge Function `supabase/functions/app-api/index.ts` independently authenticates and authorizes requests; account identifiers from the request body do not authorize database access.

- API protocol 982 and state schema 49. Update the Edge Function and frontend together; older clients are blocked from incompatible sync writes.
- `sync-meta` allows an unchanged cloud revision to be checked without downloading the full snapshot. A normal successful push returns metadata rather than the entire state.
- Before updating an existing row, the server reads its current state and checks for unexplained loss of sessions, closed work intervals, daily totals, tasks, events, badges and collection items. The update remains conditional on the authenticated account and expected revision. A rejected candidate yields a protected conflict (409) instead of a destructive write.
- The controller may merge the two copies and retry. Unresolvable conflicts remain protected and dirty; it must not advance the base revision or replace local data silently. Local changes made during an in-flight request must be preserved.
- Full server-side state checks increase DB-to-Edge traffic on existing-record writes; observe actual Supabase usage after deployment.
- Cloud synchronization is not an independent versioned backup. Keep JSON exports and review recovery conflicts instead of forcing a write.

`npm run sync:check`, `npm run deployment:check` and `npm run safety:check` verify these contracts with isolated fixtures.

## Security boundary

The repository is public; client-side code and the publishable key are not secrets. Service-role credentials and `APP_ADMIN_SECRET` belong only in Supabase's server-side secret configuration. The API validates session ownership, request size and state structure, uses account-level rate limits (migration `004_v98_safety.sql`) and restricts browser origins. HTML escaping, CSP and no-store API responses provide additional protection. CORS is not authentication. Production tables should use RLS and deny direct client grants when the Edge Function is the only data path. Never commit real credentials, personal backups, data dumps or recovery files. Existing custom login and admin authentication are retained.

## Composition boundary

`view-coordinator.js` owns cross-screen render coordination and expensive-view visibility rules. `startup-controller.js` owns the recovery → fallback → onboarding → ready lifecycle. `runtime-error-service.js` owns global runtime-error banner wiring.

`app-main.js` remains the browser composition root, but cross-feature lifecycle policy should move into small injected coordinators rather than accumulating inline promise chains and render fan-out.

## Browser regression gate and test limitations

`npm run browser:check`, `npm run admin:browser` and `npm run telemetry:browser` execute production JavaScript in headless Chromium using Chrome DevTools Protocol. The application DOM and interactions are real; browser storage and API calls are simulated with isolated fixtures. These checks do not certify native IndexedDB durability, service-worker registration, live network transport or production Supabase configuration. Those require a separate test-account deployment smoke test before importing real data.

The runner uses a Chrome-assigned debugging port, browser-level DevTools websocket and flattened page attachment to avoid fixed-port collisions. `scripts/module-manifest.js` remains the only source of truth for module files and bundle order. `npm run modules:check` rejects missing, duplicate or unlisted modules and bundle-order drift.

## Task → Focus integration

Task-linked focus sessions use `session.linkedTaskId` plus `session.linkedTaskText` as the durable relationship. `linkedTaskText` is a historical snapshot so session history remains understandable if the task is later deleted, while current task text is preferred whenever the task still exists.

`tasks/task-focus-service.js` is the single integration boundary for legacy link inference, session/task linking, linked-todo mirroring, per-task focus totals and task-focus analytics breakdowns. Focus time is derived from session history rather than duplicated onto task records, avoiding a second mutable source of truth.

A linked session todo mirrors the global task and does not independently grant todo XP. Completing the task therefore produces one task completion reward, not a session-todo reward plus a task reward. Session todo mutations update `session.updatedAt` so cloud LWW merge can observe them.

Midnight session continuation preserves the linked task relationship. At session finish, an open linked task can be completed or deliberately left open. The stats panel derives “Görevlere Göre Odak” from linked sessions for the selected period.


## Learning analytics (v94)

The analytics layer separates three kinds of evidence:

- **Objective:** focus duration, work intervals, target completion, distractions and task/session outcomes.
- **Subjective:** optional 1–5 `session.productivityRating` recorded after sessions of at least five minutes.
- **Context:** local hour, day, subject, task and session length.

`analytics/productivity-analytics.js` derives datasets without duplicating mutable totals. Hourly focus is calculated from `workIntervals` by splitting intervals at exact local-hour boundaries. A session's productivity rating is weighted by the amount of rated focus time that overlaps each hour.

Hourly distraction analysis is deliberately forward-only. v94 sessions store exact `distractionEvents` timestamps plus a tracking start timestamp. Legacy sessions retain their total distraction count for subject/session-level rates, but the application does **not** invent timestamps for them and therefore does not treat legacy hours as zero-distraction hours.

`analytics/insight-engine.js` may return at most three insights. It uses explicit evidence thresholds and confidence labels. A usable hourly pattern requires at least 3 sessions, 90 minutes and 2 different days; a strong hour requires at least 6 sessions, 240 minutes and 4 days. Rating-based hourly claims additionally require at least 3 rated sessions. Strong "best hour" language requires support from at least two independent signals (rating, exact timed-distraction rate, or target completion).

The primary learning window is a rolling 30 days, with the previous 30 days available for trend comparison. Insufficient data produces a transparent "learning" state rather than a fabricated recommendation. There is no opaque global productivity score in v94.

Schema version 48 adds:

- `session.productivityRating` (`1..5 | null`)
- `session.ratedAt`
- `session.distractionEvents[]`
- `session.distractionTrackingVersion`
- `session.distractionTrackingStartedAt`

Session rating changes update `session.updatedAt`, so existing record-level cloud merge semantics remain authoritative.


## Product telemetry & admin analytics (v95)

Product telemetry is opt-out and is collected only for users who are signed into a cloud account. Anonymous-device fingerprinting is not used. The local `ProductivityProductTelemetry` module accepts only a fixed event taxonomy and strips arbitrary properties before dispatch. `cloud-sync.js` batches accepted events only while an authenticated cloud session exists and keeps a bounded, account-scoped pending queue in LocalStorage on a best-effort basis.

The Edge Function independently validates the event name, event UUID, timestamp and per-event property whitelist before inserting into `app_telemetry_events`. Task text, subject names, notes, calendar titles and other free-form study content are not accepted by the telemetry schema. The telemetry table has RLS enabled and intentionally has no anon/client policies; reads and writes happen through the Edge Function service role.

Users can disable “Toplu ürün analitiğine katkı sağla” in the cloud-account settings. When disabled, telemetry is not queued or sent from that device. Admin metrics therefore represent signed-in, non-opted-out cloud users rather than every local-only user.

The first admin product-analytics layer focuses on:

- **Growth:** DAU, WAU, MAU and new-account trend.
- **Meaningful usage:** at least two active days plus two completed focus sessions in the last seven days.
- **Learning loop:** focus completion + session rating + Analytics use in the last seven days.
- **Activation:** new account → first task → Task → Focus → completed focus → rating → Analytics within the first seven days.
- **Retention:** D1/D7/D30 calendar-day return for accounts created after telemetry collection began.
- **Feature adoption:** unique WAU users reaching privacy-safe feature events.
- **Reliability:** sync success/failure, resolved conflicts, destructive-sync blocks and coarse runtime-error counts.
- **Release health:** aggregate active users, focus completions, ratings and sync health by `app_version`.

Retention and cohort views deliberately exclude pre-telemetry historical accounts because the product must not infer past activity that was never recorded. Admin analytics are aggregate product-development signals; account-management data remains a separate operational surface.

The release gate includes an authenticated Chromium telemetry test that verifies approved event batching, free-form task-text exclusion, and immediate opt-out enforcement.


## Analytics presentation simplification (v96)

The learning analytics engine continues to derive hourly, subject and session-duration datasets, but the user-facing statistics screen deliberately exposes less raw detail.

A new overall learning-readiness gate requires at least 3 sessions, 90 minutes of focus and 2 active days before personalized rhythm/insight surfaces appear. Before that threshold, the learning area shows one compact “Seni tanıyorum” state only. Unknown rating, target and distraction summary cards are hidden rather than rendered as placeholder values.

The 24-hour rhythm is presented as a real chart rather than 24 individual heatmap cells. Focus is the default metric. Rating, distraction and target controls appear only when their own evidence thresholds are satisfied. This preserves the underlying hour-level dataset while reducing visual noise and preventing unsupported interpretations.

Subject profiles and session-duration profile cards are no longer exposed directly to users. Their datasets remain available to the insight engine so strong patterns can still surface as concise recommendations.

Schema version 49 adds `subjectColors`, a user-controlled subject-to-color map used only for statistics presentation. New/legacy subjects receive distinct automatic palette colors up to the subject suggestion limit, and users may override them in the subject manager. Renaming a subject preserves its configured statistics color. Subject charts and subject-breakdown rows consume the same color resolver.

Session productivity rating UI remains 1–5 but uses numeric meter controls rather than emoji. Session cards also use plain “Verim x/5” text.
