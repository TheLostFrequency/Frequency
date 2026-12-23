# Frequency R2 migration (staged; not deployed)

## Stop conditions

Do not switch production, change the private storage policies or delete source files until:
- Cloudflare R2 is activated with the owner's approval and the target is a private Standard bucket.
- Supabase lifts the current egress restriction and source file downloads work.
- All source objects are copied and byte-verified; current track and transmission path mappings are verified.
- The replacement storage gateway is validated with two real accounts, unauthorized access, mobile playback, transmission, upload, editing, deletion, and Share. Keep V66/old storage available for rollback.

## Copy

Provision scoped credentials securely in a local environment or trusted private runner. Do not put credentials into JavaScript, GitHub source, screenshots or chat. Use temporary S3 credentials for migration; revoke when complete.

Install a current boto3 release in an isolated Python environment. Set:
- SOURCE_ENDPOINT: the project's official S3 endpoint from Supabase Storage settings.
- SOURCE_REGION: the source S3 region shown in Supabase.
- SOURCE_ACCESS_KEY_ID / SOURCE_SECRET_ACCESS_KEY: temporary source S3 access keys (bypass RLS, keep private).
- R2_ENDPOINT: the Cloudflare R2 S3 endpoint.
- R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY: scoped object read/write credential for the single target bucket.
- R2_BUCKET: private Standard target bucket, recommended name frequency-media.

Run `python infra/migrate_media.py` for an inventory-only dry run. After verifying the counts and destination, run `python infra/migrate_media.py --copy`. The tool preserves source bucket names as prefixes and streams through temporary files, verifying each object with SHA-256. Existing mismatched objects stop the migration; no source object is modified or deleted. Run during a controlled maintenance window to avoid concurrent uploads. Independently check destination privacy and complete mappings before changing production.

## Integration design (pending)

Keep Supabase Auth, records, RLS, founder access, and transmissions. Replace direct storage client use in `js/frequency-app.js` and `js/library-manager.js` with a server-side gateway issuing short-lived R2 URLs only after verifying the user's real session, vault entry status, owner/recipient authorization, and exact object reference. Never expose R2 API credentials to the browser. All media bytes go directly between client and private R2, never through Supabase. Ensure signed uploads are scoped, size-limited and capped by a server-side quota reservation, with cleanup of incomplete uploads. Keep authenticated audio range seeking and CORS working for Safari and Share canvas/audio. Preserve originals, never automatically transcode. Ensure shared reference deletion cannot remove an object still used in another vault. Any app migration must be tested before merge. Legacy media stays private and recoverable.

Limit initial migration to 8 GB; monitor total R2 storage, operation counts, Supabase metadata egress and actual provider billing separately. R2 has usage-based overage, not guaranteed zero cost. No billing changes are automated by this branch.

This is preparatory only, with no production deployment and no actual media transfer yet.

## Staging implementation (December 22)

- `infra/media-worker/`: private Cloudflare Worker and SQLite Durable Object storage budget; no production deployment. Uses R2 binding, no public bucket and no S3 credentials in browser code. The Worker checks Supabase Auth and the existing session/maintenance/suspension RPC before issuing a one-hour bearer media capability. For foreign paths it checks explicit recipient/track ownership using caller RLS; no service-role key. Range requests are served from R2, not through Supabase.
- `js/media-storage.js`: switches all existing upload/read/edit paths only when MEDIA_ENDPOINT is intentionally set to the verified HTTPS Worker endpoint; default empty, so Supabase remains unchanged. No automatic backend fallback after switching.
- `infra/prepare_media.py` and `infra/prepare_artwork.sh`: optional audition copies (AAC 192 kbps or 1600px max WebP at quality 90), never overwrite originals. Do not batch replace before auditioning real music and comparing story card quality. Preserve existing paths; changing extensions requires transactional reference updates across tracks and transmissions. R2 migration itself copies originals unchanged.

### Configuration and remaining gates

1. Confirm actual app origin and Worker Free plan; confirm current R2/DO pricing and limits. The 8 GB ledger is an internal conservative guard, not a Cloudflare account-wide hard billing cap. No paid upgrade requested.
2. Set the Worker publishable Supabase key as SUPABASE_KEY and a random high-entropy MEDIA_SIGNING_SECRET via secure server-side configuration. Configure INITIAL_BYTES only from the verified complete R2 inventory, before initializing the global ledger. Keep UPLOADS_ENABLED=false until read verification. Never reinitialize ledger or upload outside it after enabling. Failed attempts reserve their bytes permanently until safe offline reconciliation; this deliberately errs toward refusing further uploads. Upload cap is 40 MB audio and 8 MB covers per request; review against real files and user expectations. Founder Overseer shows reserved bytes rather than exact physical bytes.
3. Confirm current object paths and MIME mappings, including nested cover paths; verify all objects and compare exact copied byte counts. Verify Range/HEAD/CORS using actual iPhone playback, seeking, EQ and Share image/video. Check browser audio session/sign-out and expired links. A previously issued link is a bearer token until its one-hour expiry, as in V66; ensure that tradeoff is acceptable before cutover.
4. Test with at least two real accounts: direct and received audio/art, revoked sessions, suspended vaults, malicious rows/cross-vault paths, quota at the boundary, concurrent uploads, collisions, duplicate metadata, deletion and failure recovery. Live R2/DO integration not tested yet.
5. **Deletion is a launch blocker.** Existing library metadata delete remains, but the new adapter defers physical deletion and hides founder permanent account deletion while R2 is enabled. Implement reference-safe cleanup with maintenance/quiescence and a fresh privileged inventory of all tracks and transmissions, including legacy records, before deleting any object. Also implement account deletion and orphan reconciliation before enabling production; do not run old Supabase-only deletion against R2. Confirm rollback for new uploads; retain the original Supabase source data and do not delete until a complete backup/rollback path exists.
6. Verify usage at the account level after migration, including cached/uncached Supabase egress and Cloudflare requests, then enable uploads and switch the frontend in a new release with version/cache revision. Do not merge or deploy this branch as-is.
7. Local checks: `node --test infra/media-worker/*.test.mjs` (11 passing at staging), JS syntax checks, synthetic WAV audition and image preview tests. These are mocked/local tests, not end-to-end production validation.

## Resilience staging follow-up

- `offline/` is an isolated local vault and service-worker scope. It stores only explicit imported/downloaded audio copies, AES-GCM encrypted with per-record random IVs and a separate passphrase using PBKDF2-SHA256 (600,000 iterations). Metadata is encrypted and separate from audio. Local quota: 500 MB of audio, 40 MB per track. No signed URLs, Supabase credentials, or cloud requests are cached by the service worker. A local passphrase is not cloud authentication; local copies cannot be remotely revoked. Browser storage can be evicted or cleared; this is not a backup. Do not treat encrypted-at-rest data as protected against compromised same-origin scripts or an unlocked device. iPhone/PWA must be tested, including airplane-mode reopen and storage behavior.
- Chambers and login now have staged offline entry points; saving the selected song requires an already created local vault, a valid cloud session, and explicit passphrase entry. It does not retrieve unavailable source objects. No background mass downloads. Existing cloud player layout remains unchanged.
- R2 read path now uses one operation for full GETs, and cover URLs are signed in batches of at most 8, with one auth/session verification per batch and per-path authorization. Incoming Transmission keeps its normal 5-second polling cadence while healthy, skips concurrent requests, and backs off up to 5 minutes on repeated errors. Verify on actual mobile, including receiving while playing.
- R2 ledger adds a conservative 1,000 daily upload-attempt guard and founder warning at 75%/90% of the 8 GB reserved budget. These are application limits, not provider account-wide billing caps. R2 request allowance and Supabase egress remain provider-dashboard metrics; no fabricated live data. Confirm Cloudflare account is on Workers Free (current limit 100,000 requests/day) and R2 Standard, and monitor other account workloads. Never switch to paid without owner approval.
- Backup: after migration and during a write freeze, export private collection data with `psql -X -qAt -v ON_ERROR_STOP=1 -f infra/export_metadata.sql > metadata.json` using an authorized connection on a trusted encrypted drive. This excludes authentication credentials; it is not an Auth database backup. Then run `python infra/backup_media.py snapshot metadata.json NEW_BACKUP_DIR`, then `python infra/backup_media.py verify NEW_BACKUP_DIR`. It downloads media without altering cloud objects, SHA256 checks every object and metadata, and rejects changed inventories. Metadata export and media inventory must be consistent; enforce a real writer freeze including founder operations. Never commit backups or credentials. Recovery dry-run: set R2_RESTORE_BUCKET to a separate private Standard bucket and run `python infra/backup_media.py restore NEW_BACKUP_DIR`. Write recovery only after verifying account-wide free storage headroom; `--write --confirm-bucket BUCKET --confirmed-other-storage-bytes BYTES` is required; the declared bytes must include every other bucket in the same account. Actual account/metadata recovery requires planned Auth/DB restoration and ID mapping, not this media-only restore. No automatic deletion or live restore.
- `infra/audit_cleanup.py` reports candidate counts from a verified snapshot only; it protects received references and excludes legacy buckets. This is not approval to delete. Safe actual deletion and founder account removal remain launch blockers until live reference locking or a verified writer freeze and backup/recovery are implemented and tested.
- Tests: `node --test infra/media-worker/*.test.mjs offline/vault.test.mjs` passed 15 local tests; `cd infra && python -m unittest -v test_backup_media.py` passed fake-S3 snapshot/recovery/cleanup/corruption verification. JS syntax checked. The full offline browser test is staged at `infra/offline-browser-test.cjs`; run with Playwright and a real Chromium binary against a local HTTP server (use a synthetic WAV named frequency-offline-tone.wav). Browser runtime unavailable in this environment; do not claim offline playback verified. No live service or source files altered.
