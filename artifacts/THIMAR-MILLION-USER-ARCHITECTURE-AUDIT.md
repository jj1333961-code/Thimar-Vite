# THIMAR — Million-User Cloud Architecture Audit

**Phase 1 — Audit only. No implementation was performed.**  
Date: 2026-11-25  
Project: Thimar (ثمار) — Quran memorization, recitation, prayer, and family/teacher app  
Supabase project: `jbsvmpiwdwowizzfzlqr` (PostgreSQL 17.11, `eu-west-1`, ACTIVE_HEALTHY)  
Primary domain: `https://thimar.freebuff.page`

> This report is a decision document, not a change set. No table, policy, bucket, secret, deployment, domain, or production configuration was modified. The only workspace output is this Markdown report. Live checks were read-only; one anonymous count-only RLS probe was performed without retrieving row contents.

---

## Executive verdict

**The current architecture is not ready for 10,000 registered users, let alone one million.**

Two independent blockers dominate every capacity and cost estimate:

1. **Critical data exposure.** The public client key can read the account table, chat messages, conversations, and notifications because the `thimar_*` tables have `ALL true` RLS policies and anon table privileges. A count-only probe with the public anon key returned `HTTP 206` with `content-range: */4` for accounts, `*/51` for chat messages, `*/14` for conversations, and `*/21` for notifications. The account table contains `password_hash`, `password_salt`, email, phone, and profile JSON. This is a live authorization defect, not a theoretical risk.
2. **Global full-table synchronization.** Every visible client pulls **all accounts**, up to 5,000 messages, 500 conversations, 400 notifications, 400 link requests, and 2,000 tombstones every 20 seconds. At 10,000 registered users and only 120 concurrent foreground clients, that is already roughly **9 TB/day of database egress** and about **90,000 rows/s** just for the account and message pulls. Supabase free/pro quotas and a single Postgres instance cannot absorb that. At 100,000 users the same model is physically impossible.

The frontend, offline Quran/Adhan assets, Android native prayer path, and FCM plumbing are real assets worth preserving. The correct next step is **not** a rebuild or a database migration. It is a security containment and data-access rewrite: server-authorized, per-user, paginated, delta synchronization on the existing Supabase project, followed by measured vertical scaling.

**Recommendation: do not approve implementation of the proposed cloud target until the P0 security and data-access work is separately approved and completed.** The full target architecture can remain as the north star, but it must not be used to hide the fact that the current data layer is unsafe and unscalable.

---

## 1. Existing architecture

### 1.1 Diagram

```mermaid
flowchart TD
  subgraph Clients
    W[React + Vite PWA]
    A[Android WebView shell]
    I[iOS Capacitor scaffold / Safari PWA]
  end

  subgraph Cloudflare
    S[Static assets / Service Worker]
    K[Worker: /api/ai/* and /api/push/*]
  end

  subgraph Supabase["Supabase project jbsvmpiwdwowizzfzlqr"]
    P[(PostgreSQL 17.11)]
    R[PostgREST / anon key]
    E[Edge Functions]
    B[(Storage: public bucket)]
    RT[Realtime: challenge tables]
  end

  subgraph External
    G[Gemini / OpenAI-compatible provider]
    F[Firebase Cloud Messaging]
    T[TURN provider]
    Y[YouTube / tafsir provider]
    H[AlQuran / Hadith APIs]
  end

  W --> S
  W --> K
  A --> S
  A --> K
  I --> S
  W --> R
  A --> R
  R --> P
  K --> G
  K --> F
  K --> P
  E --> P
  E --> F
  E --> T
  W --> B
  W --> RT
  W --> H
  W --> Y
```

The important detail is the two paths into Supabase:

- **Browser/mobile clients use the public anon key directly against PostgREST.** RLS is the only boundary.
- **Edge Functions and the Worker use the service-role key for privileged operations** (session issuance, calls, notifications, push, TURN).
- The Worker also serves the SPA and AI proxy; it is not a general authenticated API gateway.

### 1.2 Frontend

| Item | Current state |
| --- | --- |
| Framework | React 18 + Vite 5, single-page app; no router, view state in `App.tsx` |
| Main bundle | `index-*.js` ~1.1 MB, CSS ~269 KB, ORT WASM ~29 MB, total `dist` ~43.7 MB |
| State | `localStorage` is the immediate source of truth; cloud sync is background |
| Sync loop | `pullCloud()` on load/focus/online plus `setInterval(..., 20000)` |
| Local data | accounts, notifications, link requests, conversations, messages, chats, settings |
| Offline | Service Worker `v41`; local Quran chunks, Adhan audio/images, fonts; IndexedDB/cache APIs |
| Admin | `AdminPortal` reads `loadAccounts()` from local storage; it is client-side only |
| Sessions | Custom signed token in `localStorage` (`thimar_session_token`), 24 h expiry; used only for calls |
| Auth | Custom account table and SHA-256 password hashes; **not Supabase Auth** (`auth.users` = 0) |
| Error reporting | No Sentry/telemetry; `console.warn` only |

### 1.3 Backend endpoints

#### Cloudflare Worker (production)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/ai/health` | None | Reports whether an AI key is configured |
| POST | `/api/ai/chat` | **None** | CORS `*`; forwards to Gemini/OpenAI-compatible provider; max 1,200 output tokens, no user/IP quota, no prompt-size cap |
| GET | `/api/push/key` | None | Returns VAPID public key |
| GET | `/api/push/health` | None | Masked FCM/service-role diagnostics |
| POST | `/api/push/send`, `/api/push/test` | **Origin/IP only** | Sends FCM to arbitrary `accountIds`; no signed user session; 40/min/IP in isolate memory |
| GET/POST | `/api/push/tick` | `x-thimar-tick` secret | Runs adhan/daily push scheduler |
| * | everything else | None | SPA fallback via `env.ASSETS` |

#### Vite development middleware only

`/api/ai/health`, `/api/ai/chat`, `/api/nace/health`, `/api/nace/decide`, `/api/tafsir`.

These are not implemented by `worker.js`; production behavior differs from `npm run dev`. `/api/fatwa` is called by the frontend (`FatwaPage`, `fatwaOffline`) but no production handler exists, so it falls through to the SPA HTML. That is a broken production API path, not merely an audit finding.

#### Supabase Edge Functions

| Function | Auth | Purpose |
| --- | --- | --- |
| `thimar-session` | Public anon key; username/password | Verifies SHA-256 hash and issues 24 h HMAC session token |
| `thimar-calls` | Signed session token | Call metadata state machine; no media stored |
| `thimar-notify` | FCM token bound to sender | Chat/homework push; in-memory 60/min rate limit |
| `send-push` | `THIMAR_PUSH_SECRET` | Explicit FCM push |
| `send-update-notification` | `THIMAR_PUSH_SECRET` | Version-targeted update campaign |
| `thimar-turn` | Anon key only | Issues TURN credentials; in-memory rate limit |

### 1.4 Database

- PostgreSQL 17.11, region `eu-west-1`, project healthy.
- **46 public tables**, 216 KB total, `auth.users` = **0**, 1 storage bucket.
- **82 RLS policies**, **82 indexes**; all public tables have RLS enabled except `_test_multi`.
- `thimar_*` is the real app schema; roughly 30 legacy tables (`students`, `grades`, `exams`, `attendance`, `messages`, etc.) are empty and use Supabase-Auth-style `auth.uid()` policies that cannot work because no Supabase Auth users exist.
- Realtime publication: `thimar_challenge_rooms`, `thimar_challenge_events`.
- Foreign keys are almost absent. `thimar_tasmee_sessions.account_id` is the main FK; chat, calls, notifications, and link requests are unlinked text IDs.

Live rows (approximately): 4 accounts (1 active admin, 2 active students, 1 pending teacher), 51 messages, 14 conversations, 21 notifications, 15 calls, 2 FCM tokens, 3 device authorizations, 81 nonces, 52 deletion tombstones, 3 challenge rooms, 1 memorization plan.

### 1.5 Authentication and authorization

- Account types: `student`, `guardian` (parent), `teacher`, `admin`.
- Login first calls the `thimar_login` RPC (server-side hash check and rate limit); if unavailable it falls back to local password verification.
- The frontend also calls `thimar-session` to get a signed token for calls.
- **All data reads/writes use the public anon key directly.** The session token does not authorize PostgREST reads.
- Password hashing is `SHA-256(salt + ":" + password)` — one fast round, 16-byte salt. This is not a password KDF.
- Admin/teacher/student/parent restrictions are **UI conditionals**, not server authorization. `mergeRpcAccount` and `updateAccount` can change `type`, `status`, `banned`, and profile JSON.
- The `admins` table is empty and its policies target `authenticated`; with 0 auth users it is unused. The actual admin is a row in `thimar_accounts`.

### 1.6 Storage and media

- One bucket: `thimar-chat-media`.
- **Public = true**, 25 MiB per object, no MIME allowlist, no lifecycle rule.
- 4 objects, 663,157 bytes.
- Storage policies allow any `public` role to select and insert into that bucket.
- Chat media is uploaded directly by the browser with the anon key, stored under a timestamp/random path, and returned as a permanent public URL.
- Deleting a chat message does not delete the storage object.

### 1.7 Quran and Adhan offline assets

| Asset | Size / state |
| --- | --- |
| `public/quran` | 6.5 MB; 604-page `pages.json`, 61 line chunks, Hafs text 1.4 MB, tajweed 3.1 MB, search index 2.2 MB |
| `public/adhan` | 5.3 MB; 5 prayer images + 5 Adhan audio files |
| Fonts | 288 KB local Quran fonts |
| PWA shell | `sw.js` v41; caches shell, assets, adhan, Quran lines; `thimar-quran-v1` for pages |
| Android bundle | 17 MB / 116 files under `assets/www`; 61 line chunks |
| Current APK | 72,674,862 bytes; 61 line chunks; Hafs text 1,401,218 bytes; 0 PDFs |
| 231 MB PDF | outside APK at `artifacts/mushaf-rollback/...pdf`; reader does not use it |

The Quran reader is text/chunk based (`MushafPagesText` → `loadPageLines`), with a network fallback to `api.quran.com` only if a local page chunk is absent. All 604 pages are local, so the core reader is genuinely offline. The service worker also caches Adhan images/audio. This is a strength and should be preserved.

### 1.8 AI usage

- Worker `/api/ai/chat` is the production path; Vite has a separate proxy for local development.
- Providers: Gemini (default `gemini-3.5-flash`) or an OpenAI-compatible endpoint; a local Respan gateway is documented for development.
- AI features are spread across companion chat, recitation feedback, question generation, hadith search, memorization plans, games, and admin complaint replies.
- There is **no authentication, per-user quota, caching, or cost ceiling** on the production AI route. CORS is `*`.
- `nace`/`tafsir` exist only in Vite middleware, so those production features are not actually served by the current Worker.
- `ai.ts` can also call a provider directly with a browser-stored key; that is a user-owned key path, not a server secret, but it means AI behavior is inconsistent between deployments.

### 1.9 Background jobs

- **Postgres `pg_cron` job 1**, every 5 minutes: `POST https://thimar.freebuff.page/api/push/tick`.
- The tick reads at most **2,000** `thimar_push_subscriptions`, sequentially calls AlAdhan per subscription, and sends via FCM. There is no cursor, batching, queue, retry, or sharding.
- Edge Functions send FCM sequentially per token; FCM failures are pruned but there is no dead-letter queue.
- Android prayer alerts are **native** `AlarmManager`/`setAlarmClock`, a foreground media service, a full-screen activity, and a boot receiver. This is independent of the web push tick and is the more reliable path on Android.
- `thimar_prune_fcm_tokens()` exists but is not scheduled by a visible cron job.
- No scheduled cleanup/retention for messages, notifications, tombstones, or nonces; cleanup happens opportunistically inside unrelated functions.

### 1.10 Native Android / iOS

**Android** (`packaging/android`):
- WebView shell + JS bridges: `ThimarNative` (push), `ThimarAdhan`, `ThimarUpdater`, `ThimarAssetUpdater`.
- FCM service, notification channel, native Adhan scheduling, boot restore, full-screen intent, foreground media playback, overlay permission, exact alarm permissions, battery-optimization request, APK updater with SHA-256, differential web-asset updater.
- Target SDK 34, min 23. Debug APK is compile-only signed; release build requires keystore secrets.

**iOS**:
- Capacitor scaffold only (`ios/App/AppDelegate.swift`); no Firebase/APNs integration, no native Adhan scheduling, no full-screen prayer activity.
- The documented iOS path is Safari “Add to Home Screen” PWA, with a note that a signed IPA requires macOS/Xcode/Apple signing.
- iOS background execution and alarm behavior cannot match Android; this is a product gap for prayer alerts, not a cloud-scaling issue.

### 1.11 Secrets and environment

- `.env` is ignored and was not read; `.secrets/` is ignored. No secrets are reproduced in this report.
- Public by design: Supabase URL and **anon key** (hardcoded fallback in `cloud.ts` and Gradle). The anon key is not a service-role key, but the open RLS makes it effectively a data-access key.
- Server-only secrets exist in Supabase/Worker env: `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SIGNING_SECRET`, `THIMAR_PUSH_SECRET`, `FCM_SERVICE_ACCOUNT`, `EXPRESSTURN_SECRET`/Metered credentials, `VAPID_*`, AI provider keys, `NACE_API_KEY`, `YOUTUBE_API_KEY`.
- No service-role key was found in frontend source or public assets.
- `thimar_push_config` stores a `secret_hash`, not a raw secret.
- The Android release pipeline expects `THIMAR_KEYSTORE_BASE64`, store/key passwords, and alias as GitHub secrets.

### 1.12 Roles and permissions

| Role | Current enforcement | Reality |
| --- | --- | --- |
| Anonymous | RLS only | Can read/write several `thimar_*` tables, including accounts and messages |
| Student | UI conditions | Can edit own local account JSON; cloud row is not ownership-checked |
| Teacher | UI + pending status | Teacher approval is a client-side status change; no server role check |
| Guardian/parent | UI only | Link requests are an open table; no server relationship check |
| Admin | UI only | Admin portal edits local accounts; any client able to update `thimar_accounts` can promote itself |
| Service | Service-role key | Used by Edge Functions/Worker; not exposed to client |

### 1.13 Deployment and domains

- Cloudflare Worker serves the SPA and `/api/ai`, `/api/push`; `deploy-manifest.json` points to `worker.bundle.js` and `deploy-dist` with SPA fallback.
- Custom domain `thimar.freebuff.page`; production deployment exists (Sites).
- Live probes: `/api/ai/health` → 200; `/quran/pages.json`, `/quran/lines/1-10.json`, `/quran/hafs/text.json.gz` → 200. `/quran/tajweed.json` returned **HTML fallback 2,483 bytes**, so the production site is stale/incomplete relative to `dist` (real asset 3,113,255 bytes).
- Android update metadata advertises 1.11.5 / versionCode 27, 282,369,502 bytes, GitHub release APK. Current local debug is 72.7 MB and is not a production release.
- GitHub workflows build signed APKs, iOS simulator/unsigned IPA, and run CI tests. No staging Supabase project or automated schema migration pipeline is visible.
- Supabase project is a single production project; no branching/read-replica configuration is evidenced. Region `eu-west-1` adds latency for Gulf users versus a Middle East region.

---

## 2. Proposed target architecture

### 2.1 Principles

- **Preserve** the existing Supabase project, accounts, data, custom authentication, Android/iOS builds, and offline Quran/Adhan.
- **Do not duplicate** backend functionality. Replace direct table access with a single authenticated API layer.
- **No service-role key in the client.** Keep it only in Worker/Edge secrets.
- **No full-table pulls.** Every query is scoped to the authenticated account and keyset-paginated.
- **R2 for new media**, with private objects and short-lived signed URLs; keep existing Supabase Storage data until a verified migration.
- **Measure before scaling.** Load tests and query plans gate each stage.

### 2.2 Diagram

```mermaid
flowchart TD
  subgraph Clients
    W[React PWA]
    A[Android WebView]
    I[iOS PWA / future native]
  end

  subgraph CF["Cloudflare edge"]
    D[DNS + TLS + WAF]
    S[Static Pages / assets]
    API[API Worker / gateway]
    Q[Queues + Cron]
    C[(KV/config cache optional)]
  end

  subgraph SB["Existing Supabase project"]
    PG[(PostgreSQL + PgBouncer/Supavisor)]
    RLS[Scoped RLS + RPCs]
    EF[Edge Functions: async/3P only]
    ST[(Existing Storage: private)]
  end

  subgraph Media["Cloudflare R2"]
    R2[(Private media bucket)]
  end

  subgraph External
    FCM[FCM / APNs]
    AI[AI provider with quota]
    T[TURN]
  end

  W --> D --> S
  W --> API
  A --> API
  I --> API
  API -->|signed session, account_id| PG
  API --> RLS
  API --> R2
  API --> Q
  Q --> FCM
  Q --> AI
  API --> AI
  EF --> PG
  EF --> T
  PG --> ST
```

### 2.3 Key changes (design only; not implemented)

1. **Authenticated API boundary.** A Worker (or Edge Function) validates the existing custom session, derives `account_id` from the token, validates input, enforces quotas, and only then calls Postgres. The browser never receives the service-role key.
2. **Compatibility session bridge.** Keep the existing username/password flow but mint a short-lived server session with a `account_id` claim. A Supabase-compatible JWT can also carry the same claim so RLS can use `request.jwt.claims->>'account_id'` without replacing the account system.
3. **Scoped, paginated endpoints.** `/me`, `/me/conversations?cursor=`, `/me/messages?cursor=`, `/me/notifications?cursor=`, `/me/tasmee`, etc. Hard limits plus cursors; no global `select *`.
4. **Delta sync.** `updated_since`/cursor and tombstones per entity; 60-second foreground sync or event-driven; no 20-second full pulls.
5. **RLS rewrite.** Per-account ownership; separate private credentials from public profile; revoke anon table grants; use `USING (account_id = current_account_id())`. Preserve a controlled legacy path only during app upgrade.
6. **Storage/R2.** New media goes to private R2; uploads use short-lived presigned URLs through the API; downloads use signed URLs or an authenticated media proxy; lifecycle and MIME/size limits enforced.
7. **Async push.** Queue fan-out, batch FCM, cursor over subscriptions, idempotency keys, retries/dead-letter, and per-user rate limits. The `pg_cron` tick should enqueue work, not process 2,000 subscriptions in one HTTP request.
8. **AI gateway.** Require a session, enforce per-user daily token/cost budgets, cap prompt size, cache safe answers, and remove wildcard CORS.
9. **Observability.** Structured logs, request IDs, DB slow-query logs, `pg_stat_statements`, error tracking, and synthetic checks.
10. **No auth replacement.** Keep the existing account table and password verification semantics during the transition; upgrade the hash only on successful login, with an explicit reset plan for exposed hashes.

---

## 3. Current infrastructure inventory

| Layer | Component | Observed configuration |
| --- | --- | --- |
| Edge | Cloudflare Worker | Static SPA + AI + push; no WAF/rate-limit layer in front of AI |
| Edge | Cloudflare Pages/Sites | `thimar.freebuff.page`; production published; stale `tajweed.json` |
| API | 6 Supabase Edge Functions | session, calls, notify, send-push, update-notification, TURN |
| Database | Supabase PostgreSQL | 17.11, `eu-west-1`, 46 public tables, 216 KB, 4 accounts, 0 auth users |
| DB security | RLS | 82 policies; broad `ALL true` on core `thimar_*` tables; `_test_multi` RLS off |
| DB indexes | 82 | Missing several scoping/order indexes; one JSON membership model |
| Storage | Supabase Storage | `thimar-chat-media`, public, 25 MiB, 4 objects / 663 KB |
| Realtime | Supabase Realtime | Challenge rooms/events only |
| Auth | Custom | SHA-256 `salt:password`, local session ID, 24 h HMAC token for calls |
| Push | FCM + Web Push | FCM tokens table protected; web push subscriptions table open; 5-min cron |
| AI | Gemini/OpenAI-compatible | Worker proxy, unauthenticated; no quota |
| Frontend | React/Vite PWA | localStorage-first; 20 s full sync; 43.7 MB dist |
| Offline | SW + bundled assets | 604 Quran pages, 61 chunks, Adhan audio/images, fonts |
| Android | Native WebView shell | FCM, AlarmManager, foreground service, full-screen Adhan, updater |
| iOS | Capacitor scaffold | PWA only; no APNs/native prayer scheduling |
| CI/CD | GitHub Actions | Signed APK/iOS builds, tests; no schema migration deploy job |
| Secrets | Env/GitHub/Supabase | Service role server-only; anon public; no values reproduced |

---

## 4. Scalability bottlenecks

Ranked by severity and by what fails first.

### P0 — blocked at any meaningful scale

1. **Global account pull.** `pullCloud()` selects `*` from `thimar_accounts` with no filter. Every client downloads every account, including password hashes. At 10,000 accounts this is ~15 MB per pull before messages; at 1,000,000 it is ~1.5 GB per pull.
2. **Global message pull.** `.select("*").order("created_at").limit(5000)` downloads up to 5,000 messages from all conversations for every client. The 5,000 cap silently drops older messages and creates inconsistent state.
3. **Open RLS/anon grants.** Authorization is not enforced, so adding indexes or compute cannot fix correctness or privacy.
4. **Per-20-second full sync.** Every visible client performs six queries every 20 seconds; there is no cursor, delta, backoff, or jitter.
5. **No pagination or scoping in notifications/links/conversations.** 400/400/500 caps are global, not per-user.
6. **Public chat-media bucket.** Media URLs are permanent and public; direct uploads have no ownership check.

### P1 — fails around 10k–100k

7. **Missing indexes for the actual access patterns:** notifications by recipient/time, conversations by updated time, messages by global time, link requests by time, accounts by type/status, and auth-rate-limit cleanup by window.
8. **JSONB membership arrays.** `thimar_conversations.member_ids` is JSONB; membership filters need containment/GIN or a normalized `conversation_members` table.
9. **No retention/partitioning.** Messages, notifications, tombstones, nonces, and tasmee results grow forever. Soft-deleted tombstones are pulled in full.
10. **Writes are upserts from clients.** `pushAccount`, `pushChats`, and `pushNotifications` upsert whole rows; concurrent devices last-write-wins and can overwrite newer state.
11. **Auth rate-limit table cleanup on every attempt** does `DELETE ... WHERE window_start < now() - interval '1 day'` without a window index; at high login volume this is a repeated scan.
12. **Edge/server rate limits are in-memory** (`Map` per isolate), so they reset on cold start and do not coordinate across instances.

### P2 — architecture limits at 100k+

13. **Single Postgres primary** with no read replica; EU West only.
14. **Synchronous FCM fan-out** and a 2,000-subscription tick cap.
15. **No queue** for chat notifications, media processing, or AI work.
16. **No cache layer for hot reads**; every sync hits Postgres.
17. **Large client payload**: 29 MB WASM + 1.1 MB JS + 269 KB CSS; installs and updates are expensive, even though Cloudflare serves them efficiently.
18. **No load tests, SLOs, or capacity dashboards**; growth cannot be managed empirically.

### P3 — product/native gaps

19. **iOS has no native Adhan/APNs path**, so iOS prayer alerts are not equivalent to Android.
20. **Production/dev API drift**: `/api/nace`, `/api/tafsir`, `/api/fatwa` are not served by the production Worker; `/quran/tajweed.json` is an HTML fallback in production.
21. **No staging environment or migration pipeline** for a database of this importance.

---

## 5. Capacity model

### 5.1 Assumptions (explicit)

- Registered users: 10k / 100k / 500k / 1M.
- MAU: 40% / 30% / 25% / 20% of registered.
- DAU: 30% of MAU.
- Peak concurrent foreground clients: 10% of DAU.
- Current sync: every 20 s while visible = 3 pulls/min; six queries per pull.
- Current payload: 1.5 KB per account row + 2.5 MB of capped message rows per client. Notifications/links/conversations add more.
- Post-fix sync: every 60 s; 10 KB delta payload; six indexed queries per pull.
- Storage estimates assume 12-month retention unless stated; media assumes 10% of registered upload one 0.5 MB object/month.
- Costs are infrastructure only, USD/month, before tax, support, labor, app-store fees, and AI price volatility.

### 5.2 Current architecture — theoretical load

| Registered | MAU | DAU | Peak concurrent | Current account/message rows/s | Current DB egress/day | Assessment |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 10,000 | 4,000 | 1,200 | 120 | ~90,000 | ~8.9 TB | Free/Pro quotas exhausted almost immediately |
| 100,000 | 30,000 | 9,000 | 900 | ~4.55 million | ~593 TB | Not physically or financially viable |
| 500,000 | 125,000 | 30,000 | 3,000 | ~75.2 million | ~9.7 PB | Impossible on one Postgres |
| 1,000,000 | 200,000 | 45,000 | 4,500 | ~225 million | ~29 PB | Impossible |

The egress figures are not a billing prediction; they are proof that the full-pull design cannot reach these stages. At 10k accounts, 120 concurrent clients pulling three times a minute already exhaust the 5 GB Supabase free egress in under a minute and the 250 GB Pro allowance in roughly 40 minutes.

### 5.3 Post-fix target — realistic planning numbers

| Registered | MAU | Peak concurrent | API queries/s (60 s sync) | API egress/month | DB size (12 mo) | R2 media (cumulative) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 4,000 | 120 | ~12 | ~52 GB | 1–3 GB | 2–5 GB |
| 100,000 | 30,000 | 900 | ~90 | ~389 GB | 15–35 GB | 50–100 GB |
| 500,000 | 125,000 | 3,000 | ~300 | ~1.3 TB | 75–150 GB | 250–500 GB |
| 1,000,000 | 200,000 | 4,500 | ~450 | ~1.9 TB | 150–300 GB | 0.5–1 TB |

These numbers assume the access rewrite, indexes, pagination, and retention. They are the basis for the cost table; they are **not** achievable with the current sync loop.

### 5.4 Database load and expensive queries

Highest-cost current operations, in order:

1. `thimar_accounts.select("*")` — entire table, every client, every 20 s.
2. `thimar_chat_messages.select("*").order("created_at").limit(5000)` — global sort/scan, 5k rows per client.
3. `thimar_conversations.select("*").order("created_at").limit(500)` — global sort.
4. `thimar_notifications.select("*").order("created_at").limit(400)` — no recipient scoping and no recipient/time index.
5. `thimar_link_requests.select("*").order("created_at").limit(400)` — global.
6. `thimar_deletions.select("*").limit(2000)` — global tombstones.
7. `flushAccountDeletions()` — selects up to 1,000 conversations and deletes messages/conversations without FKs or batching.
8. `thimar_note_auth_attempt()` — delete of old rate-limit windows on every auth attempt.
9. `loadAccountsFromSupabase()` — a second full account pull in some paths.

Missing indexes that matter immediately:

```sql
-- Proposed only; NOT applied.
create index concurrently if not exists thimar_notifications_recipient_time_idx
  on public.thimar_notifications (recipient_id, created_at desc);

create index concurrently if not exists thimar_conversations_updated_idx
  on public.thimar_conversations (updated_at desc);

create index concurrently if not exists thimar_chat_messages_created_idx
  on public.thimar_chat_messages (created_at desc);

create index concurrently if not exists thimar_chat_messages_sender_idx
  on public.thimar_chat_messages (sender_id);

create index concurrently if not exists thimar_link_requests_created_idx
  on public.thimar_link_requests (created_at desc);

create index concurrently if not exists thimar_accounts_type_status_idx
  on public.thimar_accounts (type, status);

create index concurrently if not exists thimar_auth_rate_limits_window_idx
  on public.thimar_auth_rate_limits (window_start);
```

`thimar_chat_messages(conversation_id, created_at)` already exists, but it cannot help a global `order by created_at`; the query, not just the index, must change.

### 5.5 Services requiring paid capacity

- **Supabase Pro at minimum**: free projects pause after one week, 500 MB DB, 5 GB egress, no daily backups. Production cannot run on Free.
- **Supabase compute Medium or larger** by 100k; Large/XL by 500k–1M. Micro will not survive the connection/query profile.
- **Cloudflare Workers Paid** once API traffic exceeds 100k requests/day; at 10k users the current sync already does.
- **Cloudflare R2** once media exceeds 10 GB or operations exceed the free allowance.
- **AI provider budget**: no free production quota; needs per-user budgets.
- **Observability/backups**: error tracking, log drains, PITR/Team plan; not optional at 100k+.
- **GitHub Actions/Apple/Google**: build minutes and store accounts; small relative to infra.

---

## 6. Free-tier limitations

| Service | Free allowance | Consequence for Thimar |
| --- | --- | --- |
| Supabase Free | 500 MB DB, 5 GB egress, 1 GB storage, 50k MAU, 2 projects, pauses after 1 week inactivity | Current sync exceeds 5 GB in minutes at 10k accounts; no production SLA/backups |
| Supabase Pro | $25 base, 8 GB DB, 250 GB egress, 100 GB storage, 100k MAU, 7-day backups; compute from $10 credit | Minimum viable paid baseline; egress overage $0.09/GB |
| Cloudflare Workers Free | 100,000 requests/day, 10 ms CPU | 10k users at 3 syncs/min = millions/day; paid required |
| Workers Paid | $5/month, 10M requests, 30M CPU ms; $0.30/M requests, $0.02/M CPU ms | Appropriate from the first serious load test |
| Pages static | Free static requests/bandwidth; 20k files, 25 MiB/file | Current assets fit; the 231 MB PDF does not |
| R2 Free | 10 GB-month, 1M Class A, 10M Class B, free egress | Media exceeds 10 GB between 10k and 100k users |
| FCM | No per-message charge; 600k messages/min project quota; 240/min/5k/hour per Android device | Free, but fan-out/queue engineering is still required |
| Supabase Edge Functions | 500k invocations free; 2M Pro; $2/M over | Chat-notification volume crosses 2M/month quickly |
| Supabase Realtime | 2M messages free; 5M Pro; 500 peak connections | Challenge rooms only; not the main sync path |
| GitHub Actions | 2,000 minutes/month free (private repos) | APK + iOS builds consume this; not a production runtime |

Pricing sources: Supabase `https://supabase.com/pricing`; Cloudflare Workers `https://developers.cloudflare.com/workers/platform/pricing/`; R2 `https://developers.cloudflare.com/r2/pricing`; Pages limits `https://developers.cloudflare.com/pages/platform/limits`; FCM quotas `https://firebase.google.com/docs/cloud-messaging/throttling-and-quotas`; FCM pricing `https://firebase.google.com/products/cloud-messaging`.

---

## 7. Estimated costs by growth stage

**Scope:** infrastructure subscription/usage only, USD/month, rounded. Assumes the post-fix architecture (scoped/paginated API, retention, R2). It excludes salaries, support, content moderation, legal, taxes, Apple $99/year, Google Play $25 one-time, and AI provider price changes.

| Stage | Supabase | Workers | R2 | AI | Monitoring/other | Estimated total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10k registered | $30–60 | $5–10 | $1–5 | $50–200 | $0–30 | **$85–300** |
| 100k | $75–200 | $10–30 | $5–20 | $300–1,000 | $50–100 | **$450–1,350** |
| 500k | $300–800 | $50–150 | $25–75 | $1,500–5,000 | $100–300 | **$2,000–6,300** |
| 1M | $800–1,500 | $100–300 | $50–150 | $3,000–10,000 | $200–500 | **$4,200–12,500** |

### Cost notes

- Supabase line at 1M assumes ~200k MAU, ~4 TB egress, ~200 GB DB, XL compute, and overage. A 100k-MAU allowance is included in Pro; MAU overage is $0.00325/MAU. Egress overage is $0.09/GB; DB overage $0.125/GB; compute sizes range from Micro $10 to Large $110/XL $210 (2026 published rates; confirm at purchase).
- Workers line assumes hundreds of millions of requests/month; $0.30 per extra million after 10M, plus CPU.
- R2 line assumes 0.5–1 TB at 1M and free egress; storage $0.015/GB-month, Class A $4.50/M, Class B $0.36/M.
- AI is the widest range because usage is currently ungoverned. It must be budgeted per active user, not left as an open endpoint.
- **Current architecture cost is not in this table because it is not a viable operating point.** At 10k it can generate tens of thousands of dollars/month in egress and still fail; at 100k the theoretical egress is millions/month. Fix the data access before optimizing price.

---

## 8. Security assessment

### Critical

1. **Anonymous read/write access to core tables.**
   - `thimar_accounts_all`: `ALL`, role `public`, `USING true`, `WITH CHECK true`.
   - Same pattern on `thimar_chat_messages`, `thimar_conversations`, `thimar_notifications`, `thimar_deletions`, `thimar_link_requests`, `thimar_memorization_plans`, `thimar_challenge_rooms`, `thimar_challenge_events`, `thimar_push_subscriptions`.
   - Anon has `SELECT` on these tables. A count-only request with the public client key returned counts for accounts/messages/conversations/notifications. No row contents were retrieved for this audit.
   - The account table contains password hashes and salts, emails, phones, and profile JSON. Exposure of the hashes is a credential-compromise event; SHA-256 is fast to brute-force.
   - **Required response after approval:** treat as a security incident, rotate exposed secrets/keys where feasible, force password resets or rehash-on-login with user notification, add audit logging, and lock RLS before any growth work.

2. **Public storage bucket with public insert.**
   - `thimar-chat-media` is public; storage policies allow `public` select and insert for that bucket.
   - Any internet user can upload objects and read existing media; no MIME/size authorization at the app layer; permanent URLs survive message deletion.

3. **No server-side role enforcement.**
   - Role is a client-controlled field. Any anonymous writer can change `type`/`status`/`banned` in `thimar_accounts`, creating admin/teacher escalation.
   - Admin portal, teacher approval, parent links, and student scoping are UI-only.

### High

4. **Password storage and session design.**
   - Single-round SHA-256 with a 16-byte salt; not Argon2id/bcrypt/scrypt.
   - `thimar-session` has no visible rate limit and reflects arbitrary CORS origins; it verifies the same fast hash.
   - 24 h HMAC token in `localStorage`; no refresh/revocation; XSS or device access exposes it.
5. **Unauthenticated AI proxy.**
   - `POST /api/ai/chat` with CORS `*`, no session, no per-IP/user quota, no prompt byte cap. Anyone can spend the owner’s AI credits and use the Worker as a relay.
6. **Unauthenticated push send.**
   - `/api/push/send` checks Origin/Referer and a per-isolate IP map, but empty Origin (non-browser clients) passes; arbitrary `accountIds` are accepted. It can spam users and consumes FCM/service-role capacity.
7. **TURN credential endpoint.**
   - Anon-key access issues relay credentials; in-memory rate limits do not coordinate. Abuse can consume TURN bandwidth.
8. **Native asset updater has no manifest signature.**
   - `ThimarAssetUpdater` downloads JS/assets from a fixed domain over HTTPS and verifies SHA-256 from the same manifest. A compromised domain/TLS or release account can deliver arbitrary JavaScript into the WebView. SHA-256 is integrity against corruption, not publisher authentication.
9. **APK updater trusts metadata from the same domain.**
   - It verifies size/SHA-256 and Android verifies the APK signature, which is good, but the metadata itself is not signed. A compromised site could point to an attacker APK signed with a different key; Android would reject it, but downgrade/UX abuse remains possible.

### Medium

10. **No CSP** on the SPA; `localStorage` tokens and account data are exposed to any injected script.
11. **`_test_multi` has RLS disabled** (1 row); test tables should never exist in production.
12. **Legacy tables use broad `authenticated` policies** (`attendance`, `grades`, `messages`, `repo_settings`, `admins`). With 0 auth users they are dormant, but adding Supabase Auth would activate broad access.
13. **Rate limiting is per isolate/in-memory** for push, notify, and TURN; cold starts reset it and instances do not share state.
14. **PII in localStorage** on shared devices; no encryption at rest or app-level lock.
15. **No structured security logging/alerting** for mass reads, failed logins, or admin changes.
16. **CORS reflection** in `thimar-session`/`thimar-calls`; should be an explicit allowlist.
17. **Chat media orphaned on delete**; no lifecycle or moderation.
18. **Public update metadata + unauthenticated AI** makes cost/abuse detection difficult.

### Positive controls worth keeping

- `service_role` is not in the client bundle; service-role operations are server-side.
- FCM token table has RLS with no anon policies and revokes anon/authenticated.
- Secure device authorization uses a 32-byte secret, bcrypt hash, nonce replay protection, and account checks.
- `thimar-calls` verifies a signed session and rejects caller-ID mismatch.
- `send-update-notification` and `send-push` require a shared secret.
- Android APK update verifies size and SHA-256; Android signature verification still applies.
- Offline Quran assets are local and not dependent on the cloud.

---

## 9. Database scaling strategy

### 9.1 Immediate (before any growth work)

- Freeze schema changes; take a logical dump and verify PITR/backup availability.
- Lock `thimar_accounts` and chat/message tables behind an authenticated API; revoke anon grants only after a forced app update path is ready.
- Remove `_test_multi` from production and archive legacy empty tables after approval.
- Add the missing indexes listed in §5.4 using `CREATE INDEX CONCURRENTLY`.
- Replace global pulls with scoped, keyset-paginated queries; add `LIMIT` plus `(created_at,id)` cursors.
- Separate `account_private` (hashes, salts, reset tokens) from `account_profile`; never expose private columns through PostgREST.
- Set statement timeouts and per-role connection limits; use Supavisor transaction pooling.

### 9.2 10k–100k

- Supabase Pro + Small/Medium compute; enable daily backups/PITR as required.
- Normalize `conversation_members` (or add a GIN index on `member_ids` if the JSONB model is retained) and index membership lookups.
- Add retention: messages 12–24 months (product decision), notifications 90 days, tombstones 90 days, nonces 24 hours, audit 1 year.
- Batch deletes in chunks; never delete unbounded sets in one transaction.
- Move new media to R2; keep old storage read-only, then migrate with checksums.
- Put push fan-out behind a queue; page subscriptions with a cursor; remove the 2,000 hard cap.
- Add per-user AI quotas and caching.

### 9.3 500k

- Large/XL compute; read replica for admin/analytics reads only; primary handles writes and user sync.
- Partition `thimar_chat_messages`, `thimar_notifications`, and `thimar_tasmee_sessions` by month (or hash account for very hot tables), with automated partition creation/retention.
- Move media fully to R2 with lifecycle rules; use image resizing at the edge.
- Add a dedicated analytics store/warehouse; do not run product analytics on the primary.
- Introduce an event/queue pipeline for notifications and push; idempotency and dead-letter.
- Load-test at 2–3× projected peak; use query plans and `pg_stat_statements` to gate.

### 9.4 1M

- XL/2XL compute or a tuned self-managed/read-replica topology; PgBouncer/Supavisor at scale.
- Consider Citus/partitioning or a separate messaging database only if measurements prove the primary cannot meet SLOs. Do not shard preemptively; it complicates auth, admin, and data preservation.
- Regional read replicas / data residency decision for Gulf users; EU West may be acceptable for reads but not ideal for writes.
- Formal SLOs: p95 API < 300 ms, sync success > 99.5%, push enqueue < 5 s, RPO/RTO defined.
- Cost and capacity reviews monthly; AI budget caps per plan.

---

## 10. Migration and rollback plan

No migration is approved or executed in this phase. The plan is designed to preserve the existing Supabase project, every account, and all data.

### 10.1 Preconditions

- Written approval of P0 remediation and a maintenance window.
- Fresh logical backup + verified restore into a non-production database; PITR enabled on production.
- Row counts/checksums for `thimar_accounts`, conversations, messages, notifications, calls, tasmee sessions, storage objects.
- Secret inventory and rotation plan; no secret values in tickets/chat.
- A forced-update mechanism for Android and a web capability check for old clients.
- Staging environment using the same schema (separate project or isolated schema) — **not** destructive tests on production.

### 10.2 Phased cutover

1. **Build the API in parallel.** Add read-only scoped endpoints and compare their results with the old pulls for a sample of accounts. No writes yet.
2. **Dual-read, single-write.** New clients read via API; old clients keep old reads. Writes go through one path; verify counts and conflict behavior.
3. **Canary.** 1% of clients on the new path; monitor errors, latency, and data diffs.
4. **Expand.** 10% → 50% → 100%, with a kill switch to the old path.
5. **Lock down.** Revoke anon table grants and remove broad policies only after the old-client population is below the agreed threshold and forced update is live.
6. **Cleanup.** Archive legacy tables, `_test_multi`, and expired tombstones in separate approved changes; never drop user data in the same release.

### 10.3 Rollback

| Failure | Rollback |
| --- | --- |
| New API errors | Flip feature flag to old read path; keep writes on the old path |
| Bad RLS/policy | Restore previous policy migration; re-grant anon only as a temporary incident measure, with monitoring |
| Data corruption | PITR restore to a verified timestamp; replay from backup; preserve forensic copy |
| Client incompatibility | Keep old app version supported; halt rollout; server returns capability response |
| Push/AI abuse | Disable the endpoint or require auth; rotate provider keys; block origins |

Rollback must be rehearsed in staging. A security rollback that re-opens anon access is an incident decision, not a normal release path.

---

## 11. Prioritized roadmap

### P0 — Security containment (0–2 weeks; blocking)

- Treat the anon table exposure as a live incident; preserve evidence and notify the owner.
- Put all `thimar_*` reads/writes behind an authenticated API; revoke anon table grants.
- Make storage private; add signed/presigned access and upload authorization.
- Add auth to AI, push-send, and TURN; per-user/IP quotas; explicit CORS.
- Add MIME/size limits; stop public uploads.
- Rotate exposed credentials and plan forced password reset/rehash.
- Add missing indexes and query timeouts.
- **Exit gate:** anonymous requests cannot read accounts/messages; AI/push cannot be used without a session; no service-role key in client; incident review signed off.

### P1 — Data access rewrite (2–6 weeks)

- Scoped `/me` APIs with keyset pagination and delta cursors.
- Replace 20 s full sync; add backoff/jitter and 60 s foreground sync.
- Normalize conversation membership or add a GIN index; add retention jobs.
- Server-side role checks for admin/teacher/parent/student.
- Add staging, load tests, and dashboards.
- **Exit gate:** 10k-user load test within SLO; no query returns another account’s rows; egress within plan.

### P2 — Paid baseline and media (1–3 months)

- Supabase Pro + Medium compute; backups/PITR.
- R2 private media, lifecycle, image resizing; migrate old objects with checksums.
- Queue-based push fan-out and retries; remove 2,000 cap.
- AI budgets and caching.
- **Exit gate:** 100k simulated users; p95 sync < 300 ms; storage/egress forecast validated.

### P3 — 500k readiness (3–6 months)

- Large/XL compute; read replica for analytics; partition hot tables.
- Regional latency review; CDN/cache tuning; 29 MB WASM loading strategy.
- Cost anomaly alerts; per-feature unit economics.
- **Exit gate:** 500k capacity test and restore drill.

### P4 — 1M readiness (6–12 months)

- 2XL/tuned topology; multi-region read strategy; formal SLOs and on-call.
- Data residency/legal review; retention automation; disaster recovery exercise.
- **Exit gate:** independent architecture review and 1M-scale load/cost model.

---

## 12. Approval decisions requested

1. **Approve P0 security remediation** as a separate, urgent workstream before any growth feature.
2. **Choose the auth boundary:** keep custom sessions behind a Worker API, or mint Supabase-compatible JWTs carrying `account_id` (no account replacement). Recommendation: Worker API first; JWT bridge only if RLS is retained.
3. **Approve data retention** for messages, notifications, tombstones, and tasmee results.
4. **Set an AI budget and per-user quota**; decide whether client-owned AI keys remain supported.
5. **Decide media policy** (R2, size/MIME limits, moderation, retention).
6. **Define RPO/RTO and backup tier**; confirm Pro/Team and PITR.
7. **Confirm iOS priority**: PWA-only or native APNs/Adhan work.
8. **Approve a staging environment and load-test budget**; do not test destructive changes on production.

### Final position

**Do not approve the million-user target architecture as an implementation project yet.** Approve the audit findings and the P0/P1 remediation design first. The existing Supabase project, accounts, offline Quran/Adhan assets, and Android native prayer path can be preserved; the data-access and authorization layers must be replaced before scale, not after.

---

## Appendix A — Observed endpoint/deployment evidence

- Production `GET https://thimar.freebuff.page/api/ai/health` → 200, `configured: true`, model list includes `gemini-3.5-flash`.
- `GET /quran/pages.json` → 200, 97,589 bytes; `/quran/lines/1-10.json` → 200, 11,238 bytes; `/quran/hafs/text.json.gz` → 200, 287,416 bytes.
- `GET /quran/tajweed.json` → 200 `text/html`, 2,483 bytes (SPA fallback); local `dist` file is 3,113,255 bytes. Production is stale.
- `npm run gateway:smoke` previously exited 1 locally because `/api/ai/chat` was not running on the dev server; production differs.
- Supabase project health: ACTIVE_HEALTHY, PostgreSQL 17.11, `eu-west-1`.
- Anonymous count-only probe: accounts 4, chat messages 51, conversations 14, notifications 21; no rows printed.

## Appendix B — Table inventory (public, grouped)

**Core app:** `thimar_accounts`, `thimar_notifications`, `thimar_conversations`, `thimar_chat_messages`, `thimar_link_requests`, `thimar_deletions`, `thimar_calls`, `thimar_fcm_tokens`, `thimar_device_authorizations`, `thimar_binding_nonces`, `thimar_auth_rate_limits`, `thimar_push_config`, `thimar_push_subscriptions`, `thimar_runtime_flags`, `thimar_update_notifications`, `thimar_notification_audit`, `thimar_tasmee_sessions`, `thimar_memorization_plans`, `thimar_challenge_rooms`, `thimar_challenge_events`.

**Legacy/education (mostly empty):** `students`, `profiles`, `admins`, `teachers`-related JSON in accounts, `subjects`, `grades`, `attendance`, `assignments`, `assignment_submissions`, `exams`, `exam_attempts`, `daily_tasks`, `join_requests`, `messages`, `notifications`, `recitations`, `record_elements`, `extra_elements`, `proctor_*`, `proctoring_incidents`, `repo_settings`, `app_snapshots`, `ai_question_history`, `quran_bookmarks`.

**Test:** `_test_multi` (RLS disabled, 1 row). Must be removed in an approved cleanup.

## Appendix C — Evidence limitations

- No production write test, load test, or destructive migration was performed. The audit is configuration/source/read-only evidence plus one anon count probe.
- Cost estimates are planning ranges, not quotes; provider prices and exchange rates can change.
- No physical-device or 1M-user load test exists yet.
- The 231 MB Quran PDF is outside the APK and is not used by the reader; this audit does not change that product decision.
- The workspace dev server was not running after the runner restart; production probes above were collected before the restart.
