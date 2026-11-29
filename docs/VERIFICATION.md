# Verification — 30 November 2026

## Gemini-only runtime

Google Gemini is the sole AI integration, using the official pinned `@google/genai` JavaScript SDK and reviewed free-tier model `gemini-3.5-flash-lite`. Provider selection, alternate adapters, their integration commands/environment variables, obsolete tests and documentation were removed from this project. The laptop's installed software and unrelated files were not uninstalled or deleted. No paid billing was enabled and no API key was invented or printed.

The same Gemini-only runtime is used in local development and in the production container. No external laptop process or model is required. Runtime source and UI checks contain no references to removed AI integrations. Historical database metadata is preserved until successful Gemini reanalysis and is not rendered as an obsolete provider name.

## Genuine API results

`npm run verify:live` made actual Gemini requests for all five user-requested non-sensitive descriptions and one Hindi electrical-hazard description, without inserting application records. All six passed structured/evidence/context checks. Meaningful score differences were verified rather than exact hardcoded factors:

| Description/context | Severity | Urgency | Impact | Safety flag |
| --- | --- | --- | --- | --- |
| WiFi garden exposed wire (Hinglish) | 8 | 9 | 5 | true |
| Damaged washing-machine pipe, flooding 3rd floor | 7 | 9 | 7 | true |
| Accumulated water and leaking pipes | 6 | 7 | 5 | true |
| Non-working classroom fan | 2 | 3 | 3 | false |
| Smoke from electrical panel | 10 | 10 | 9 | true |
| Exposed electrical wire (Hindi) | 8 | 9 | 7 | true |

These are recorded actual sample outputs in `live-results.json`, not fixed application rules or an accuracy guarantee. The original-language risk evidence is validated against the submitted text. Gemini supplied distinct summaries/categories, factors and short rationales. Account-specific free quota still applies; application budgets do not promise unlimited availability.

## Genuine record preservation and local UI

A consistent SQLite backup was integrity-checked before migration. Genuine complaint IDs #5, #6 and #7 remain. Original descriptions, locations, selected categories, creation/resolution timestamps and statuses are unchanged. #6 was already resolved and stayed resolved; pending reports stayed pending. Only analysis/model/factor metadata changed through authenticated reanalysis. All three now contain successful Gemini analysis. No dummy/application records were inserted by verification. See `gemini-preservation.json` and `local-results.json`.

The actual local browser checked the public form, external-processing disclosure, admin login/logout, successful Gemini results, no obsolete provider UI text, 390px layout and no page JavaScript errors. Existing frontend design, direct student reporting, admin authorization, weighted score, safety/manual-review tiers, 48-hour escalation and resolution remain.

## Regression and container evidence

| Check | Result |
| --- | --- |
| Backend suite | 50 passed, zero failures (`backend-test-results.txt`) |
| Isolated browser suite | 26 checks passed (`browser-results.json`) |
| React production build | Passed |
| Genuine Gemini inference | Six non-sensitive context/language cases passed |
| Daily/minute/client quotas | Atomic SQLite counters, hashed addresses, concurrency guard, persistence across reopen; budget denial saves valid reports with non-AI fallback |
| Gemini failures | Invalid key (including HTTP 400 key errors), exhausted quota/rate limits, network, service error, invalid fields/evidence, refusal/truncation and timeout covered |
| Production settings | HTTPS origin and absolute persistent DB path required; valid admin hash required; explicit proxy trust; origin pinning and Secure cookies |
| Proxy/header safety | Untrusted forwarding cannot enable HTTPS; CSP/HSTS/no-sniff/anti-framing checks passed |
| Production image | Built locally from Dockerfile; non-root runtime and compiled frontend; secrets/database files excluded |
| Container smoke test | Health endpoint, HTTPS enforcement, Secure admin cookie, 401 for anonymous admin access, complaint/admin session persistence after restart, no environment file inside image |
| Container isolation | Temporary test volume only; no real Gemini call or application DB access; test container/volume removed (`container-results.json`) |
| Database and auth restart | Existing process-restart regressions continue to pass |

The deterministic fixture helper exists only under tests; production has no mocked AI provider. Regression tests inject controlled responses into isolated databases and do not use the actual key. The non-AI safety guard is a conservative rule-based fallback and cannot claim Gemini success. Unknown-risk failures get priority manual review, not routine priority.

## Deployment status and limits

A tested application container, persistent-volume compose setup, HTTPS reverse-proxy configuration and deployment guide are supplied. No public host/account, DNS, certificate or remote database migration has been provisioned. Real public TLS and host backup/redeploy behavior must be checked on the selected host. Use a single app instance with durable SQLite storage; ephemeral free-host disks are unsuitable. Free-host eligibility/capacity and project quotas require operator verification. `DEPLOYMENT.md` documents current free options/restrictions and production secret configuration. No purchases, paid upgrades, public deployment, push or merge occurred.

The operator previously confirmed the Gemini key project has billing disabled. The local key remains in the ignored server environment file. The application requires that explicit confirmation, restricts the configured free-tier model, does not auto-retry/continue requests and never changes account billing state. Free-tier external processing/privacy terms remain relevant for genuine campus data.

## Presentation and reproduction

The existing five-slide HTML/PDF/PPTX is updated for Gemini as the sole provider, meaningful live factors, non-AI fallback, rate budgets, external-processing disclosure and persistent HTTPS hosting requirements. Synthetic ranking comparisons remain explicitly isolated-test evidence.

```sh
npm test
npm run build
npm run verify:ui
npm run verify:live
npm run slides
npm run pptx
```

The live command makes real Gemini calls but never inserts complaints. Backend: `npm --prefix server start`; frontend: `npm --prefix client run dev`. Local website: http://127.0.0.1:5173/. Production instructions are in `DEPLOYMENT.md` and `deploy/.env.example`.

## Frontend polish — 30 November 2026

The green-and-cream design and existing typography are retained. Provider banners, complaint numbers and default technical metadata have been removed from the visible layout. Cards keep priority, date, location, original text, score and a short reason; safety evidence and failed analysis remain visible. Native keyboard-accessible analysis disclosures are collapsed by default. The five dashboard statistics use the existing API values. Successful student submissions reset the form and show only “Complaint submitted successfully.” in a small white toast that dismisses after three seconds.

All 50 backend tests, 26 isolated browser checks and the React build pass. Browser coverage includes keyboard disclosure toggling, hidden metadata, preserved long descriptions with shortened display titles, toast dismissal/reset, failed submissions, analysis failure/retry, resolution, authorization, automatic queue refresh and layouts at 320, 390, 768 and 1440 pixels. Synthetic reports remain confined to in-memory test databases.

A separate read-only inspection of the actual website verified all six currently existing complaints remain byte-for-byte unchanged, including stored analysis and scores. No live inference or new complaint submission was requested against that database for this frontend change. See `frontend-polish-results.json` and `screenshots/polished-*.png`. The earlier Gemini-only live-inference and presentation evidence above records the prior integration task; its original three-record snapshot is not the current complaint count. Gemini, backend/authentication code, ranking and database functionality were not modified for the frontend polish.
