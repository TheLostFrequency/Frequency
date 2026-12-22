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
