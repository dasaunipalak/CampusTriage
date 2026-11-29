# CampusTriage

AI-assisted campus complaint reporting with **Google Gemini as the sole AI provider**, SQLite persistence and a protected admin queue. Students submit directly without signup/login. The existing frontend and deterministic prioritization policy remain.

## Local setup

Requires Node.js 22.13+ and npm:

```sh
npm ci
npm --prefix server ci
npm --prefix client ci
cp -n server/.env.example server/.env
```

Enter your real key **locally** in ignored `server/.env`. Never put it in chat, frontend variables or Git:

```dotenv
GEMINI_API_KEY=your-local-key
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_FREE_TIER_CONFIRMED=true
```

Use an [AI Studio key](https://aistudio.google.com/api-keys) whose project has paid billing disabled. Set `GEMINI_FREE_TIER_CONFIRMED=true` only after verifying that fact. The SDK cannot infer the project's billing tier from the key. No billing/account upgrade is performed by the application.

`gemini-3.5-flash-lite` is listed with free input/output tokens and structured-output support in [Google's model documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). This was checked on 30 November 2026 and genuine API calls succeeded with the configured key. Availability/quotas may change. The official `@google/genai` JavaScript SDK is pinned in the server lockfile. There is no provider selector, alternate AI adapter, local-model dependency or automatic provider substitution.

Set `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` locally. Generate a scrypt hash by reading a 12+ character password from stdin:

```sh
read -s 'admin_password?Admin password: '; echo
printf '%s' "$admin_password" | node server/scripts/hash-admin-password.js
unset admin_password
```

Copy the output hash into the environment file. Existing local credentials continue to work; create fresh credentials for a public deployment.

```sh
npm run build
npm --prefix server start
# Another terminal:
npm --prefix client run dev
```

Open http://127.0.0.1:5173/. The backend also serves the production frontend at http://127.0.0.1:3001/. The Gemini key stays on the server. No laptop AI process or model download is required.

## Complaint analysis

Only the actual submitted description is sent to Gemini. Email/phone contacts are redacted. Location, selected category, complaint ID, admin credentials and sessions are not included. The form discloses external Google processing and asks users to avoid personal details. Google's free tier may use submitted content to improve products; review campus consent/privacy requirements before public use.

Gemini returns validated structured JSON with `summary`, `category`, numeric `severity`, `urgency`, `impact`, `possibleSafetyRisk`, original-text `riskEvidence`, `needsReview` and a brief `priorityReason`. Factors must be finite numbers from 0 to 10; unknown fields, blank text, malformed JSON, truncated/refused output and invented evidence are rejected. The prompt supports English, Hindi, Hinglish, informal language and common spelling mistakes. No complaint-specific output or scores are hardcoded.

Model factors and rationale persist with `gemini-analysis` scoring provenance. The unchanged backend formula is:

`score = 0.4 × severity + 0.3 × urgency + 0.2 × impact + 0.1 × waiting`

`waiting = min(10, elapsedHours / 6)`. Policy order is safety concern, uncertain priority manual review, routine reports waiting at least 48 hours, then routine weighted score. Ties use oldest-first/ID as before. Model explanations are separate from the backend policy reason. Factors are estimates, not calibrated safety measurements.

When Gemini fails, the valid complaint is still stored. A separate conservative rule-based guard flags recognized potential hazards; otherwise failure receives priority manual review rather than a routine/safe conclusion. The UI explicitly labels this **Non-AI safety fallback**. `analysisStatus` stays failed until a valid Gemini response succeeds. Invalid keys, exhausted free quota/rate limits, network/provider errors, timeouts, invalid fields and ungrounded evidence use safe diagnostics; raw provider errors, headers and keys are never logged.

## Quota protection

The SDK uses a bounded deadline, one request attempt, no continuation, and no tools/search/caching. Application limits apply before both submission analysis and admin retries:

- `AI_REQUESTS_PER_MINUTE=5` across the application.
- `AI_REQUESTS_PER_DAY=20` across the application.
- `AI_REQUESTS_PER_IP_PER_HOUR=5` per client.
- `AI_MAX_CONCURRENT=1` per process.

These conservative application budgets are not a statement of Google's current project limits. Lower them if your actual free allowance is smaller. Counters and a random hashing salt persist in SQLite, so restart does not reset daily budgets. Raw client IPs are not stored in quota buckets. If the budget is exhausted, a valid new complaint still saves with non-AI fallback. Free-tier exhaustion never enables paid billing. Wait for quota reset and retry manually.

## Admin and persistence

Admin sessions use random opaque HttpOnly/SameSite=Strict cookies and hashed server-side SQLite tokens with 12-hour expiry. Logout revokes tokens. Login throttling remains ten attempts per IP per minute. Admin mutations validate origin; queue, statistics, retry and resolution require authentication. Student authentication endpoints do not exist.

Startup creates schema only and never seeds complaints. The default SQLite path is `server/data/campus-triage.sqlite`; an existing `DB_PATH` retains its configured file. All genuine records, original inputs, creation/resolution timestamps and status survive migration/restart. Admin retry updates analysis metadata/factors in the same row and supports historical results without showing obsolete provider names. Resolved rows remain stored and included in totals.

The admin dashboard derives total/pending/resolved and pending safety/manual-review/overdue/routine distributions from database rows. It refreshes after resolution, on opening/focus, manually and every 15 seconds. Empty databases show “No complaints have been submitted yet.” Resolved-only databases show “No pending complaints.”

## API

- `POST /complaints`: public `{category, description, location}`; nonblank description/location bounded to 5000/200 characters. Categories: electrical/plumbing/infrastructure/cleanliness/internet/general (legacy omitted category defaults general). Supplied scores, status, AI output and timestamps are ignored. Returns 201 after saving, including non-AI fallback when analysis fails. Validation returns 400; oversized requests return 413.
- `GET /api/status`: safe Gemini configuration/session verification state; never the key.
- `GET /healthz`: SQLite health without a Gemini request.
- `POST /api/auth/admin/login`, `GET /api/auth/admin/me`, `POST /api/auth/admin/logout`: admin session lifecycle.
- `GET /complaints` and `GET /api/admin/dashboard`: authenticated queue/statistics snapshots.
- `POST /complaints/:id/reanalyse`: authenticated retry/migration of stored input; no new complaint row. Successful current-model results and concurrent duplicate retries return 409.
- `PATCH /complaints/:id/resolve`: authenticated idempotent resolution, preserving the first resolution timestamp. Unknown IDs return 404.

## Production preparation

See [deployment instructions](docs/DEPLOYMENT.md), `Dockerfile`, and `deploy/compose.yaml`. The same Gemini-only backend serves the compiled frontend remotely. Production requires an HTTPS `APP_ORIGIN`, explicit trusted-proxy hop configuration, fresh admin secrets, server-side Gemini secrets and an absolute `DB_PATH` on a persistent volume. It rejects insecure production requests, issues Secure admin cookies and adds CSP/HSTS/no-sniff/anti-framing headers. Bind publicly through a controlled TLS proxy, with the backend port private.

The container runs as a non-root user and excludes secrets/database files. A persistent named `/data` volume retains complaints, sessions and rate budgets. Use a single instance; ephemeral/serverless disk is unsuitable for the current SQLite design. A free eligible VM with persistent storage can be considered, but no host/account, public DNS or TLS certificate has been provisioned. The deployment guide documents current free-host restrictions; no purchases or paid billing are needed or enabled by this task.

## Verification

```sh
npm test
npm run build
npm run verify:ui
npm run verify:live
npm run simulate
npm run slides
npm run pptx
```

The regression suite uses only isolated temporary/in-memory databases and injected test responses; no runtime test-response provider exists. The live command makes real Gemini calls for the five requested non-sensitive descriptions plus a Hindi case and never inserts application records. It checks contextual categories, electrical hazards and meaningful numerical differences (for example smoke versus a broken fan), rather than exact hardcoded scores.

Evidence: `docs/live-results.json`, `docs/local-results.json`, `docs/gemini-preservation.json`, `docs/backend-test-results.txt`, `docs/browser-results.json`, `docs/VERIFICATION.md`, and the updated presentation. Backups remain ignored under `server/data/backups/`. No genuine complaints are deleted, no test records enter the application database, and nothing is pushed, merged or publicly deployed before review.
