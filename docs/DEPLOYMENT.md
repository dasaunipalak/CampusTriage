# Deployment instructions — Gemini-only CampusTriage

The same Gemini-only Node backend serves the built frontend locally and remotely. No laptop-hosted model or service is needed. This guide prepares deployment; it does not create an account, publish the application, enable billing or purchase resources.

## Hosting and persistence

Use one container/VM instance with a persistent volume mounted at `/data`. SQLite, admin session hashes, daily AI budgets and genuine complaints all live in that volume. Keep the volume when restarting/redeploying. Do not scale multiple replicas onto independent databases or run SQLite on ephemeral/serverless filesystems.

Free option to evaluate: [Oracle Cloud Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) documents eligible compute and persistent block storage. Availability, signup verification, home-region capacity and idle-instance reclamation apply. Select only resources explicitly marked Always Free and stay within their current quotas. No account/resource has been provisioned by this task, and paid upgrades must not be enabled.

[Render Free](https://render.com/docs/free) supports managed HTTPS but loses local files, including SQLite, on restart/redeploy/spin-down, and cannot attach a persistent disk on its free web plan. Its free database also has expiry limits. Therefore it is not an appropriate persistent production home for this unchanged SQLite design. A free static-only frontend host cannot run the backend by itself. No specific hosting account or always-available free capacity is guaranteed here.

## Production configuration

Copy `deploy/.env.example` to ignored `deploy/.env` on the selected remote host. Use the host's secret manager instead where available. Set:

- `GEMINI_API_KEY`: a real key from a free-tier AI Studio project with paid billing disabled.
- `GEMINI_MODEL=gemini-3.5-flash-lite` and `GEMINI_FREE_TIER_CONFIRMED=true` only after checking project billing state. The application cannot infer billing tier from the key.
- `PUBLIC_HOST`: your actual DNS name pointing to the remote host.
- `APP_ORIGIN=https://your-actual-hostname` with no path/query.
- `ADMIN_USERNAME` and a **fresh production** scrypt `ADMIN_PASSWORD_HASH`. Do not reuse development credentials. Generate a hash by passing a 12+ character password through stdin to `server/scripts/hash-admin-password.js`; never put it in a command argument or Git.
- Start with conservative `AI_REQUESTS_PER_MINUTE=5`, `AI_REQUESTS_PER_DAY=20`, `AI_REQUESTS_PER_IP_PER_HOUR=5`, and `AI_MAX_CONCURRENT=1`, adjusting downward to match the actual Google project allowance if needed. These are application budgets, not a promise about Google's quotas.

Compose sets `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3001`, `DB_PATH=/data/campus-triage.sqlite`, and `TRUST_PROXY=1`. Production startup refuses a non-HTTPS origin, relative/missing database path or missing admin credentials. Expose only the TLS proxy, not the backend port. The proxy must overwrite forwarding headers; do not blindly trust forwarded client IP/protocol values from the internet. See [Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/).

## Build and start on the selected host

After DNS and the firewall allow HTTP/HTTPS ports 80/443:

```sh
cd deploy
cp -n .env.example .env
# Edit .env locally with the remote host's real values.
docker compose build
docker compose up -d
docker compose ps
```

The included Caddy proxy terminates HTTPS and obtains certificates for the configured actual hostname. It routes internally to `app:3001`. The app does not publish port 3001 externally. The proxy and SQLite data each use persistent named volumes. Do not run `docker compose down -v` unless you intentionally want to delete those volumes. `/healthz` checks SQLite without spending Gemini quota and supports plain internal health probes; other production requests require HTTPS through the trusted proxy.

The Docker image installs production server dependencies, serves the compiled frontend, runs as the unprivileged `node` user, and excludes environment files, keys, databases, Git, local build artifacts and documentation from its build context. Both supported AMD64/ARM64 Node platforms can build the Dockerfile; build on the target platform or use an appropriate buildx platform target.

## Transfer the genuine database safely

Do not package the laptop database into the image or upload it to Git. Stop application writes during migration and use SQLite's backup API to create a consistent backup (include WAL contents through the backup API rather than copying a live database file alone). Verify `PRAGMA integrity_check` returns `ok` and compare complaint IDs/counts before proceeding.

With the destination app stopped and its persistent volume created, copy the verified backup to the volume as `/data/campus-triage.sqlite` and ensure the container's `node` user can read/write it. Keep the pre-migration backup separately. Start the app, verify all genuine IDs/inputs/statuses and correct counts, and test a normal restart before accepting the deployment. Local provider history remains stored; the UI offers Gemini reanalysis for historical results without displaying obsolete provider names.

## Security and quota safeguards

Admin cookies are HttpOnly, SameSite=Strict and Secure in production, with server-side token hashes and 12-hour expiry. Admin login, logout, queue/statistics, retry and resolution remain protected; browser admin mutations must match the configured origin. Login attempt throttling remains active. Production responses include a restrictive CSP, HSTS on secure requests, anti-framing and no-sniff headers.

Gemini requests have no automatic retries/continuation, one configured model and a bounded deadline. Persistent SQLite budgets cover minute/day totals and salted client-address digests; raw IP addresses are not stored in quota buckets. Concurrency is limited per app process. Over-budget valid submissions are still saved and receive clearly labelled non-AI fallback, rather than losing a report or silently consuming more Gemini quota. Expired counters are pruned. Keep a single app instance and back up its database.

Only complaint descriptions are sent externally. Email/phone contacts are redacted before sending, and selected category, location, IDs and session/admin details stay local. The student form discloses Google Gemini processing and asks users to avoid unnecessary personal details. Google's free tier may use submitted content to improve products; review campus consent/data policies before actual public use.

## Acceptance before making a public service available

Verify real HTTPS, fresh admin credentials, unauthorized requests returning 401, origin rejection, Secure cookies, persistent complaint/session/budget data after restart/redeploy, backup/restore, the non-AI fallback under quota/network failures, and the actual free project limits. Monitor resource/quota exhaustion without enabling paid billing. No public URL, DNS, certificates or remote storage has been created by this task; these require an approved host and its secrets/configuration.
