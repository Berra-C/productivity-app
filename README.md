<div align="center">

# PRODUCTIVITY APP

**FOCUS · PLAN · TRACK · GROW**

A local-first workspace for focused work, planning and personal progress.

[Open the app](https://berra-c.github.io/productivity-app/)

</div>

## What it does

The app connects planning with actual work. Tasks describe what you intend to do; recorded focus intervals show what you accomplished. Personal analytics help you understand your routine without comparing yourself to other users.

| Feature | Purpose |
| --- | --- |
| Focus sessions | Track focused time, pauses, session targets and subjects. |
| Tasks | Create, schedule, label and repeat tasks; start a focus session from a task. |
| Calendar | See planned events and actual work intervals in week, month and year views. |
| Analytics | Review daily totals, subject distribution, work rhythm and learning insights when enough evidence is available. |
| Goals and streaks | Track consistency and daily progress. |
| Trees, XP and badges | Visualize personal milestones and progress. |
| Cloud sync | Optionally keep your history across signed-in devices. |

The interface is responsive and can be installed as a PWA on supported browsers. A cloud account is optional for local use.

## Your data and privacy

- **Local-first storage:** IndexedDB is the main local store. Small LocalStorage caches and emergency copies supplement it; they are not the authoritative durable snapshot.
- **Account separation:** local snapshots and sync metadata are scoped to the account or guest. Older unassigned data is kept separately until its owner explicitly imports it.
- **Recovery:** the app retains rotating daily recovery points and snapshots before sensitive operations. Export JSON backups periodically and before updates; browser storage can be cleared or evicted.
- **Cloud safety:** client and server check for unexplained missing records and reduced work history. A revision match alone is not enough to allow a destructive write. Conflicting data may require manual review.
- **Telemetry:** signed-in users may opt out of aggregate product analytics in account settings. Free-form task text, subjects and notes are not accepted by the telemetry event schema.

Cloud sync is not a substitute for an independent backup. If a sync or local storage failure appears, export the available data before clearing browser storage or attempting a recovery. Do not force an import when the app reports an unresolved conflict.

## Technical overview

- Static HTML, CSS and JavaScript, served through GitHub Pages.
- Modular runtime under `assets/js/modules/`, composed by `assets/js/app-main.js`.
- A committed production bundle (`assets/js/app.js`) generated from the module manifest.
- Supabase Edge Function (`app-api`) handles custom account/session authentication, authorized sync and product analytics. Postgres stores cloud snapshots.
- Public client configuration uses a publishable API key; server credentials belong only in Supabase Secrets.
- V98.2 uses sync protocol **982** and state schema **49**. The login format and admin authentication remain unchanged.

## Project structure

```text
assets/
  css/                     Styles
  js/
    app-main.js            Browser composition root
    app.js                 Generated production bundle
    cloud-sync.js          Account UI and API transport
    modules/               Domain, UI, storage and sync modules
scripts/
  build-app.js             Bundle generator
  module-manifest.js       Canonical module order
  checks/                  Regression and release checks
  fixtures/                Shared test doubles
supabase/
  functions/app-api/       Server-side API and analytics
  migrations/              Database migrations
index.html                 Application
admin.html                 Administration
manifest.webmanifest       PWA metadata
sw.js                      Service worker
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries and persistence/sync invariants.

## Development and checks

Use Node.js 22 or newer. Headless Chromium is required for the browser regression checks (set `CHROMIUM_BIN` if needed). The project has no external npm runtime dependencies.

```sh
npm run build           # regenerate app.js after source edits
npm run check           # complete release gate
npm run safety:check    # storage, integrity and server-sync suites
```

The safety checks use a simulated IndexedDB and an in-memory REST fixture, not a live Supabase project. The browser checks exercise the actual DOM with simulated storage/API. Native IndexedDB durability, service-worker behavior and real multi-device sync must be checked separately in a deployed test account. Passing the automated checks is not a guarantee of error-free production operation.

## Deploying an update

1. Export local data and back up the existing cloud state and Edge Function code privately.
2. Apply any missing database migrations in order. Existing V97 deployments need `004_v98_safety.sql` for V98.2; do not reapply older migrations unnecessarily.
3. Update the `app-api` Edge Function and deploy it. Retain the working JWT configuration and server-side secrets. The frontend and backend must agree on the sync protocol.
4. Publish the matching frontend and generated bundle together. Preserve existing icons, hosting settings and custom deployment configuration.
5. Verify account login, task and session creation, reload, offline edits and synchronization in a separate test account/profile before using a real account or importing a recovery file.

The source repository is public. Never commit service-role keys, admin secrets, actual user data, recovery exports, database dumps or environment files. Enable repository secret scanning and account two-factor authentication where available. Client-side CORS/CSP are additional protections, not substitutes for authorization.
