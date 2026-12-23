# FCM Security Review — Thimar (Android)

Date: 2026-12-16. Branch: `fcm-range-hardening`. No APK published and `public/updates/android.json` not changed.

## 1. Release certificate SHA vs documented fingerprints

- Release keystore: `packaging/android/thimar-release.jks`, alias `thimar`.
- Verified with `keytool -list -v`:
  - SHA-1:   `E8:EC:AD:1E:33:C5:8A:50:7F:24:7B:12:D5:4B:D8:17:58:70:9A:83`
  - SHA-256: `9D:70:99:E4:13:04:21:E5:79:11:88:B8:EB:74:83:13:71:EA:7A:64:83:E2:C9:89:DF:AE:5D:78:5A:7C:49:F9`
- These match `FCM-SETUP.md` and `google-services.json` expectations.
- `app/build.gradle`: `versionCode 42`, `versionName "1.11.19"`. No versionCode-42 APK artifact exists yet (latest is build 40); release build was not run because no publish is allowed before FCM proof.
- Status: PASS (certificate side). Firebase Console SHA entry still requires manual action by the owner (not verifiable from this environment).

## 2. Runtime secrets placement (Freebuff Sites vs Cloudflare)

- Freebuff Sites reads env vars from Freebuff Settings → Project settings → Secrets. Cloudflare Pages secrets do NOT apply automatically.
- Required names: `FCM_SERVICE_ACCOUNT` (full service account JSON), `THIMAR_PUSH_SECRET` (same value in Sites + Supabase + GitHub), `SUPABASE_SERVICE_ROLE_KEY` (optional but recommended).
- Code reads them via `env.FCM_SERVICE_ACCOUNT`, `env.THIMAR_PUSH_SECRET`, `env.SUPABASE_SERVICE_ROLE_KEY` (see `worker-push.js`).
- Production check: `GET https://thimar.freebuff.page/api/push/health` returns `{"error":"NOT_FOUND"}` currently. The push routes are not live in the deployed worker. Redeploy the Freebuff Sites worker (including `push.js`) before health checks.
- Status: BLOCKED on redeployment + secret entry. No secrets were placed in the repo.

## 3. Device secret storage (localStorage / SharedPreferences)

- Web: `src/lib/nativePush.ts` stores `thimar.deviceSecret.${accountId}` in `localStorage`. XSS on the app origin could read it and bind/ act as the device. Mitigations present: CSP in production, trusted-origin check in `PushBridge`, HTTPS only.
- Android native: `TokenSync.java` stores the secret in `SharedPreferences` (`thimar.push`, `MODE_PRIVATE`). App-private but not encrypted at rest by default.
- Recommendation: migrate native storage to Android Keystore / `EncryptedSharedPreferences` (`androidx.security:security-crypto`). Web side cannot use Keystore; keep device secret lifetime short and clear on sign-out (already done in `unregisterNativePush`). Avoid logging the secret (verified: `LaunchLog` only logs HTTP status, not body/secret).
- Status: REVIEWED; Keystore migration is a recommended follow-up (not applied to avoid breaking the auth flow without device tests).

## 4. Test account identity and targeted delivery

- Test accounts defined: `thimar-fcm-receiver-test` (recipient), `thimar-fcm-sender-test` (sender). No production accounts used.
- Server-side delivery (`sendFcmToAccounts` in `worker-push.js`) filters tokens by `account_id IN (...)`, so notifications go only to targeted accounts. `readTokens` uses either service role or `thimar_push_tokens(p_secret, p_account_ids)` scoped to the requested IDs.
- Status: DESIGN VERIFIED in code. DB-level verification of `thimar-fcm-receiver-test` account_id requires Supabase access (not available here).

## 5. `thimar_bind_fcm_token_secure` production tests

Code-level guarantees (verified by `tests/android-security.test.mjs`, 10/10 pass and `SECURITY_GATE_OK`):
- Binding requires `p_device_secret` (bcrypt device secret) + `p_request_nonce` (≥32 chars). Legacy RPC `thimar_bind_fcm_token` is revoked and raises `LEGACY_FCM_BINDING_DISABLED`.
- `TokenSync.bind` no longer falls back to legacy; unauthorized devices are skipped without 401.
- RLS on `thimar_fcm_tokens`: no policies for anon/authenticated; direct read → permission denied (401).
- Replay protection: nonce reuse rejected (migration-level, requires DB test).
- Wrong secret rejected (migration-level, requires DB test).
- No device secrets or FCM tokens in logs (verified: `LaunchLog` logs status/text only, not payload).
- Status: CODE VERIFIED; DB/production replay and wrong-secret tests require Supabase service role key (not available here).

## 6. `/api/push/health`

- Endpoint not currently reachable in production (`NOT_FOUND`). Once the worker is redeployed and secrets set, call:
  `GET https://thimar.freebuff.page/api/push/health` (no secret needed for health; secret only for `/api/push/send` and `/api/push/tick`).
- Expected: `fcm.serviceAccount: ok`, `fcm.oauth: ok`, `supabase.tokenSource: service_role` or `secret_rpc`, `tokensReadable: true`.
- The health report never includes the secret or service account private key.
- Status: BLOCKED on redeployment.

## 7. Real FCM test on a test device

- Plan: `artifacts/FCM-REAL-TEST.md`. Use a real Android 13+ device or `google_apis_playstore` image, APK build 42 (debug), accounts `thimar-fcm-receiver-test` / `thimar-fcm-sender-test`.
- Test matrix: app open, background, fully closed, notification tap → `/settings/updates?update=1`, token refresh, offline/online, duplicate tag, non-target account receives nothing.
- Status: NOT RUN (no real device / secrets in this environment). Must be completed and evidenced before any APK publish or `android.json` update.

## UI changes applied in this session

- Regenerated PWA/Android icons from `public/images/thimar-icon-source.png` via `scripts/generate-app-icons.py` (no design change).
- Challenge settings sheet now includes "إعادة جولة الشرح" (re-show explanation) button that resets and opens the challenge tour.
- Increased font size/scale of question-type list in the difficulty hint (`arena-level-types`).

## Android Keystore follow-up (recommended)

1. Add `androidx.security:security-crypto` to `packaging/android/app/build.gradle`.
2. Replace `prefs.getString(KEY_SECRET)`/`putString` in `TokenSync.java` with `EncryptedSharedPreferences` backed by a Keystore key.
3. Keep the same `accountSecret()`/`saveAccountSecret()` API so `nativePush.ts` and `PushBridge` are unaffected.
4. Test on a real device before shipping.

## Conclusion

Certificate fingerprints match. Code-level security checks pass (`SECURITY_GATE_OK`, 10/10 android-security tests). Production push routes are not live and secrets are not verifiable from this environment; FCM real delivery remains unproven. No APK published and `public/updates/android.json` unchanged (still 1.11.17 / 40).
