# CampusTriage — Software Requirements Specification

Version 2.0 · 30 November 2026 · Gemini-only implementation

## 1. Scope and actors

Students submit genuine maintenance complaints directly without an account. Authenticated admins inspect evidence, priority and real statistics, retry failed/historical analyses and resolve complaints. Google Gemini is the sole AI integration for local development and remote hosting. The same code runs without a laptop-hosted service. No deployment, purchase, billing upgrade, push or merge is authorized by this implementation task.

## 2. Requirements and acceptance evidence

| ID | Requirement | Verification |
| --- | --- | --- |
| FR-01 | Direct category/location/description form without student signup/login/OTP | API and browser checks |
| FR-02 | Preserve genuine original inputs, IDs, timestamps and status in persistent SQLite | Migration/reopen/restart tests; preservation report |
| FR-03 | Sole official `@google/genai` integration, configured server-side key and reviewed free-tier model | Gemini adapter and live inference tests |
| FR-04 | Validate summary, category, bounded severity/urgency/impact, safety flag, original-text evidence, review flag and brief rationale | Schema/provider/API regressions |
| FR-05 | Support English, Hindi, Hinglish, informal wording and spelling variation | Prompt, live sample and conservative-guard checks |
| FR-06 | Use actual validated AI factors in the unchanged weighted formula | API persistence and ranking tests |
| FR-07 | Safety first, uncertain priority review next, then inclusive 48-hour escalation and routine weighted score | Safety/ranking/simulation tests |
| FR-08 | Save valid reports despite Gemini/configuration/quota/network/response failures | Failure and budget-exhaustion API tests |
| FR-09 | Label rule-based fallback explicitly Non-AI safety fallback, never Gemini success | Browser error/retry checks |
| FR-10 | Authenticated retry updates existing record's analysis/factors, preserves original inputs/status, blocks duplicates | Retry and genuine-record migration checks |
| FR-11 | Authenticated idempotent resolution retains the first resolution timestamp and stored row | API/browser/restart checks |
| FR-12 | Database-derived total/pending/resolved and priority distributions; clean empty state | API/browser checks |
| FR-13 | Preserve secure admin login, authorization, session expiry and server-side logout revocation | Auth/production regressions |
| FR-14 | Persistent minute/day/client AI budgets and limited concurrency; no paid fallback | Quota/reopen/concurrency tests |
| FR-15 | Production HTTPS compatibility, trusted-proxy configuration, server secrets and persistent storage | Deployment configuration/header/cookie/container checks |
| FR-16 | Clear external processing disclosure and data minimization | UI/browser and redaction tests |

## 3. AI contract

The required structured object is `{summary, category, severity, urgency, impact, possibleSafetyRisk, riskEvidence, needsReview, priorityReason}`. Text fields must be nonblank. Numerical factors must be finite numbers in [0,10]. Evidence is null or an exact contiguous case-sensitive substring of the original description; a safety flag requires evidence and always triggers human review. Additional fields and partial/malformed/refused/truncated results are rejected. No response or complaint-specific factor is hardcoded.

Only description text is submitted through Gemini's official JavaScript SDK, with JSON schema and MIME type, no tools/search/caching, one attempt, no automatic continuation and a bounded deadline. Email/phone contacts are redacted; location, selected category, IDs, admin credentials and sessions remain outside the request. Originals remain local in SQLite. The form discloses Google processing and asks users to avoid personal details. Free-tier processing terms must be assessed before public use.

`GEMINI_API_KEY` and `GEMINI_MODEL` are server-only settings. The current reviewed model is `gemini-3.5-flash-lite`; genuine requests establish availability with the locally configured key. Operator confirmation of disabled paid billing is required; account billing tier cannot be inferred from a key. No alternate AI integrations, model substitution or provider-selection logic exist.

## 4. Failure and quota policy

Invalid keys, unavailable models, exhausted free quota/rate limits, network/service errors, timeout, invalid fields and ungrounded evidence produce static safe diagnostics. Raw SDK errors/messages/headers and keys are never logged. Every valid complaint is persisted even when analysis cannot run. A separate conservative guard detects general hazards; unknown-risk failures receive priority manual review and never a routine/safe inference by default. The UI labels fallback as non-AI and keeps analysis failed until a valid Gemini retry succeeds.

Before an AI request, the app atomically checks persistent minute/day/client budgets in SQLite. Raw client IP addresses are not stored: keyed digests use a random persisted salt. Quota counters survive restart and expired entries are pruned. Concurrent requests are limited per app process. Defaults are 5 requests/minute, 20/day, 5/client/hour and one concurrent call; configure downward to fit actual free-project limits. Budget denial saves the new complaint with non-AI fallback rather than making a request. No automatic retry loop or paid billing change occurs.

## 5. Ranking

`score = 0.4 severity + 0.3 urgency + 0.2 impact + 0.1 waiting`.

`waiting = min(10, elapsedHours / 6)`; negative time clamps to zero. Policy order: safety concern, priority manual review, routine waiting >=48h, routine numeric score. Safety/review/overdue groups use oldest-first/ID ties; routine scores descend with oldest-first ties. Model rationale does not replace backend policy. Numerical model estimates are not calibrated safety measurements.

## 6. Architecture, data and security

React retains the existing design and hash routes. Vite proxies API paths in development; production Express serves the compiled frontend and APIs from one origin. The analyzer factory instantiates only Gemini. Dependency injection and deterministic fixtures exist exclusively for isolated tests; startup never seeds complaints.

SQLite stores genuine inputs, selected category, UTC timestamps, pending/resolved status, JSON analysis, safe failure metadata, model/provenance, attempt count, factor values, admin session token hashes and AI-budget counters. Schema changes are additive. Historical metadata remains readable without displaying obsolete provider names; Gemini reanalysis preserves original inputs and resolution status. Resolved rows continue contributing to total/resolved statistics. The production database must reside on a persistent volume, backed up and integrity-checked before migration.

Admin cookies are HttpOnly, SameSite=Strict, Secure in production, expire after 12 hours and are revoked server-side on logout. Login throttling remains ten attempts/IP/minute. Queue, statistics, reanalysis and resolution are admin-only. Admin browser mutations match the configured origin. Production startup requires an HTTPS APP_ORIGIN, absolute DB_PATH and valid admin hash; trusted proxy hops are explicit. Untrusted forwarded headers cannot enable HTTPS. Production adds CSP, secure-transport, anti-framing and content-type protections. Health checks inspect SQLite without spending Gemini quota.

## 7. Deployment and verification limits

A non-root multi-stage container, persistent SQLite volume and optional TLS reverse-proxy compose configuration are supplied. No local model/laptop dependency exists in the deployed app. Use one instance and a durable volume; ephemeral free-host disk is incompatible with persistent SQLite. Hosting account, eligible free capacity, DNS, production secrets and real TLS must be supplied/verified before public use. See `DEPLOYMENT.md` for current authoritative free-host restrictions. No external resources or paid billing have been provisioned.

The live verification command uses the five requested non-sensitive complaints plus a Hindi hazard and never inserts application data. It checks contextual categories, hazards and meaningful score differences rather than exact hardcoded factors. Regression tests cover Gemini validation/errors, privacy, budgets, auth, HTTPS/proxy settings, safety, scoring, resolution and restart persistence in isolated databases. Reports and the presentation distinguish actual API results from injected tests and synthetic ranking comparisons. Successful samples are not an overall accuracy or emergency-response guarantee.
