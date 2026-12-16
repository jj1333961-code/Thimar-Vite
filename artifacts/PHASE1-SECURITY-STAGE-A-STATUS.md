# Thimar Phase 1 — Stage A checkpoint

**Date:** 25 November 2026  
**Production project:** `jbsvmpiwdwowizzfzlqr` (Supabase, Postgres 17, eu-west-1)  
**Status:** Stage A completed as far as current credentials allow. **No production policy, credential, session, storage object or application file was changed.** Remediation did not proceed because the mandatory backup/restore gate is incomplete and the first RLS change would lock out every existing account.

---

## 1. Environment and working tree

| Item | State |
|---|---|
| Git branch | `main` |
| Commit | `842909e34cab4f6e9af2f79f91b27d35aec77535` |
| Work tree | Contains pre-existing changes from earlier work; no Phase 1 security commit was made |
| Production database | Supabase `jbsvmpiwdwowizzfzlqr` — `ACTIVE_HEALTHY` |
| Existing database branches | Only `main`; no separate staging database |
| Managed backups | `SUPABASE_LIST_BACKUPS` returned `[]`; `pitr_enabled: false`; backup schedule request returned HTTP 402 |
| Storage | Bucket `thimar-chat-media`, public, 25 MiB limit, 4 objects |
| Web hosting | Freebuff Sites production Worker `site-6dfd9cbd31ed4b6196d5bc1275807c86` at `https://thimar.freebuff.page` |
| Android | GitHub `jj1333961-code/Thimar-Vite`; no release-signing credentials available locally |
| Edge Functions | `thimar-session`, `thimar-calls`, `thimar-notify`, `send-push`, `send-update-notification`, `thimar-turn` |

The public anon key is embedded in the shipped web/Android client, as previously documented. It is not a service-role key and was not used for any write.

---

## 2. Backup created

**Location:** `backups/security-phase1-2026-11-25T20-41-09-017Z/`  
**Manifest SHA-256:** `7c99aacd92448465ff480571456430ae5e7012789cab7ad842cc1566be96bd69`  
**Method:** read-only PostgREST export using the public anon key, plus download of the four known public storage objects.

| Result | Count |
|---|---:|
| Public tables inventoried | 46 |
| Tables exported and restorable | 39 |
| Tables **not accessible to the backup identity** | 7 |
| Chat media objects downloaded and hashed | 4 / 4 |
| Total backup size (data + media + configuration) | about 1.1 MB |

The 39 exported tables include all application content that is currently public: 4 accounts, 51 chat messages, 14 conversations, 21 notifications, 52 deletion tombstones, 2 link requests, 3 challenge rooms, 1 memorization plan, and the rest.

### Protected tables not obtained

These tables answer `401` to the public key and are not in the backup:

- `thimar_auth_rate_limits` (current row count 0)
- `thimar_binding_nonces` (89)
- `thimar_device_authorizations` (3)
- `thimar_fcm_tokens` (2)
- `thimar_notification_audit` (0)
- `thimar_tasmee_sessions` (0)
- `thimar_update_notifications` (1)

They contain device credentials, FCM tokens, replay-prevention nonces and operational records. No database password, service-role key or management token is available in this workspace, and the project has no managed physical backup or PITR. A **complete** backup cannot honestly be claimed.

I did not print password hashes, tokens or private message content.

---

## 3. Restoration test

**Tool:** PGlite 0.6.0 (PostgreSQL-compatible WASM) in an isolated local data directory.  
**Schema:** `backups/security-phase1-schema.sql`, generated from the live catalog for all 46 tables.  
**Test script:** `backups/restore-test/restore.mjs`.  
**Report:** `backups/security-phase1-2026-11-25T20-41-09-017Z/restore-report.json`.

| Check | Result |
|---|---|
| Manifest checksum | ✅ `manifest.json: OK` |
| Per-file SHA-256 verification before insert | ✅ 39/39 |
| Tables restored with matching row counts | ✅ 39/39 |
| Failed restores | 0 |
| Storage byte sizes and SHA-256 | ✅ 4/4 |
| Tables not restored | 7 (not in backup) |

**Limitation:** this is a data-recoverability test, not a full production-equivalent restore. It does not recreate defaults, foreign keys, indexes, triggers, RLS policies, grants, extensions or Edge Functions, and PGlite is not a production Postgres replacement. A real `pg_dump`/`pg_restore` into a separate Supabase staging project remains required before any production DDL.

---

## 4. Current exposure re-confirmed (read-only)

The vulnerabilities are still live. Probes used the public anon key with `limit=0` and `Prefer: count=exact`; no rows were downloaded or modified.

| Relation | HTTP | Count visible to anon |
|---|---:|---:|
| `thimar_accounts` | 206 | 4 |
| `thimar_chat_messages` | 206 | 51 |
| `thimar_conversations` | 206 | 14 |
| `thimar_notifications` | 206 | 21 |
| `thimar_deletions` | 206 | 52 |
| `thimar_link_requests` | 206 | 2 |
| `thimar_challenge_rooms` | 206 | 3 |
| `thimar_memorization_plans` | 206 | 1 |
| `_test_multi` (RLS disabled) | 206 | 1 |
| `thimar_fcm_tokens` | 401 | protected |
| `thimar_binding_nonces` | 401 | protected |
| `thimar_device_authorizations` | 401 | protected |
| Public chat media object | 200 | 88,550 bytes downloadable |

Still present:

- `ALL TO public USING (true) WITH CHECK (true)` on `thimar_accounts`, `thimar_chat_messages`, `thimar_conversations`, `thimar_notifications`, `thimar_deletions`, `thimar_link_requests`, `thimar_challenge_rooms`, `thimar_challenge_events`, `thimar_push_subscriptions`, `thimar_memorization_plans`.
- Public SELECT and INSERT policies on `storage.objects` for `thimar-chat-media`; bucket `public = true`.
- `_test_multi` has RLS disabled.
- Broad authenticated policies on `admins`, `app_snapshots`, `attendance`, `extra_elements`, `grades`, `join_requests`, `messages`, `notifications`, `proctoring_incidents`, `record_elements`, `repo_settings`, `subjects`; these are not reachable by anon today but would become over-privileged under a future JWT model.

The full policy inventory and table list are in the query evidence used to build this checkpoint. No second audit was commissioned; this is the current state measured before remediation.

---

## 5. Why remediation stopped here

The required safety gate is explicit: **a migration that could cause data loss or authentication lockout must stop and be reported.** That gate is now met:

1. **No complete backup.** Seven protected tables, including FCM tokens and device authorizations, cannot be dumped with available credentials.
2. **No staging database.** The project has only `main`; managed backups are absent and PITR is disabled. PGlite proves data recovery but cannot validate Supabase RLS, grants, Edge Functions or Auth JWT behavior.
3. **Login would break immediately.** `public.thimar_login` does **not exist** in production. The shipped client reads `thimar_accounts.password_hash` and `password_salt` and verifies the password locally (`src/lib/auth.ts` and `src/lib/cloud.ts`). Revoking those columns or replacing the `ALL` policy before a client release would make login impossible for all 4 accounts.
4. **Old Android clients cannot be force-updated.** The release keystore password is unavailable locally; a new APK cannot be signed with the existing identity. Locking the tables would strand current Android installs.
5. **Storage and chat are coupled to public URLs.** `uploadChatMedia` calls `getPublicUrl`; making the bucket private without a signed-URL client change breaks chat media.
6. **No deploy path for Edge Functions.** The Supabase connector exposes read/invoke but no function deployment; server-side auth changes cannot be shipped from this workspace.
7. **AI and push protections require coordinated client changes.** `/api/ai/chat` has wildcard CORS and no authentication/quota; `/api/push/send` accepts client-supplied `accountIds` with only an Origin check and IP rate limit. Requiring sessions without shipping clients would break these features.

Applying RLS now would be the exact "authentication lockout" the request forbids. I did not apply it.

---

## 6. Remediation status

| Area | Status | Evidence / blocker |
|---|---|---|
| Environment inventory | **COMPLETED** | Project, bucket, hosting, workflows, functions mapped |
| Backup of public app data | **IMPLEMENTED AND VERIFIED (PARTIAL)** | 39/46 tables, 4 media |
| Complete backup of protected tables | **BLOCKED** | 401; no DB password/service role; no managed backups/PITR |
| Isolated restore test | **IMPLEMENTED AND VERIFIED (SCOPE LIMITED)** | 39/39 tables in PGlite; not full Postgres |
| Recovery procedure | **IMPLEMENTED** | This document + restore script/schema |
| RLS/public policy remediation | **BLOCKED — NOT APPLIED** | Would lock out login; no staging/client rollout |
| Password hashing upgrade | **NOT FIXED** | SHA-256 single round still in `thimar-session` and client |
| Login rate limiting | **NOT FIXED** | No `thimar_login` RPC; `thimar_auth_rate_limits` covers device auth only |
| Session rotation/revocation | **NOT FIXED** | 24h HMAC token; no revocation store |
| Server-side role enforcement | **NOT FIXED** | Roles still enforced in UI and direct table writes |
| Storage privacy/signed URLs | **NOT FIXED** | Public bucket + public URLs |
| AI auth/quota | **NOT FIXED** | `/api/ai/*` open, wildcard CORS |
| Push send authorization | **NOT FIXED** | Arbitrary account IDs accepted |
| Edge Function review | **IMPLEMENTED (READ-ONLY)** | Session/calls/TURN/notify/send-push inspected |
| WebView asset manifest trust | **NOT FIXED** | SHA-256 comes from the same server |
| Security headers/CORS | **NOT FIXED** | Wildcard CORS remains on AI/session/calls |
| Audit logging | **NOT FIXED** | No auth/admin/session audit trail |
| Incident assessment | **OPEN** | No database/storage access logs; exposure period cannot be bounded |
| Production deployment | **NOT ATTEMPTED** | Safety gate failed |

No item is marked **FIXED AND VERIFIED** merely because code or a backup exists.

---

## 7. Required inputs to continue

1. **Complete database backup:** a Supabase database password/connection string, provided through project secrets (never chat), so `pg_dump` can run against a read replica or direct connection; or a managed backup/PITR export. This is needed for the 7 protected tables.
2. **Isolated staging:** a separate Supabase staging project or an approved database branch, with the same schema and a sanitized/restored data set. No production DDL until it passes there.
3. **Client rollout path:** Android release keystore credentials and a distribution plan for the installed base, plus approval for the web/Android update. The client must stop reading password hashes and use server-side auth before RLS is narrowed.
4. **Server deployment path:** ability to deploy the updated Edge Functions (`thimar-session`, `thimar-calls`, notifications) and/or Worker routes.
5. **Incident decision:** approval to force password resets and revoke all current sessions after the new auth path is live. Existing hashes must be treated as compromised.
6. **Rollback authority:** a maintenance window and explicit approval to apply the staged migration, with the old policies retained as a rollback migration.

---

## 8. Safe rollout after those inputs

1. Restore the complete dump into staging; run the security test matrix there.
2. Deploy a server-side login/session endpoint that returns a safe account object and a revocable session token; issue Supabase-compatible JWTs if RLS is to use `auth.uid()`.
3. Ship web and Android clients that no longer read `password_hash`/`password_salt`, use the new session, and use signed media URLs.
4. Verify login, chat, notifications, challenges, push, AI, teacher/guardian/admin flows against staging.
5. Apply the policy migration in a transaction; keep rollback; run anonymous/cross-account probes.
6. Force password reset and revoke existing sessions; rotate exposed secrets.
7. Verify production, then close the incident with logs and user notification as required.

Until steps 1–3 exist, applying the policy change would be unsafe and would violate the non-negotiable preservation rules.

---

## 9. Backup contents and artifacts

- Backup manifest and data: `backups/security-phase1-2026-11-25T20-41-09-017Z/`
- Backup script: `scripts/security-phase1-backup.mjs`
- Restore schema: `backups/security-phase1-schema.sql`
- Restore test: `backups/restore-test/restore.mjs`
- Restore report: `backups/security-phase1-2026-11-25T20-41-09-017Z/restore-report.json`
- Configuration snapshot: `backups/security-phase1-2026-11-25T20-41-09-017Z/config/` (`.env.example`, Worker sources, deploy manifest, six Edge Function sources, migrations and the two previously prepared SQL drafts). No secret values are included.

The `.gitignore` now excludes `backups/security-phase1-*/` and `backups/restore-test/node_modules/` to prevent an accidental commit of user data or password hashes.

The backup directory contains sensitive account and message data. It must be moved to encrypted storage and must not be committed or uploaded.
