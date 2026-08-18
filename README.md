## Start locally

Install dependencies:

```bash
npm install
npm run dev
```

`npm run dev` and `npm start` keep the combined API-and-worker process for local
testing. In production, run and scale them independently with `npm run
start:api` and `npm run start:workers` after building. The API exposes `GET
/health/live` for liveness and `GET /health/ready` for MongoDB/Redis readiness.
Redis authentication, TLS, database number, and connection timeout are
configurable through the `REDIS_*` variables in `.env.example`; JSON request
bodies are limited to `256kb` by default through `JSON_BODY_LIMIT`.
Scraped manufacturer normalization uses `NORMALIZATION_MODEL` (default
`openai/gpt-oss-20b`); configure it to a JSON-mode text model available to the supplied
Groq API key.

The server runs at:

```text
http://localhost:8080
```

The browser UI is available at:

```text
http://localhost:8080/app/
```

It includes account signup, password login, Google and GitHub OAuth, requirement submission with
matching criteria, and an authenticated view of the user's saved manufacturer
matches. The showcase keeps the resulting SourceMatch token in browser session
storage only, validates restored sessions through `/auth/me`, and revokes the
server-side session through `/auth/logout`.

The UI is optional and isolated under `public/`. Disable it while keeping every
API available by setting:

```bash
SERVE_UI=false npm run dev
```

To remove the UI permanently later, delete `public/`, remove the optional UI
block from `src/app.ts`, and remove `COPY public ./public` from the
`Dockerfile`.

Use `http://localhost:8080/app/` when running locally. If the UI is opened from
`file://` or a local static server on another port, it automatically sends API
requests to `http://localhost:8080`. For a separately hosted UI in another
environment, set the `api-base-url` meta tag in `public/index.html` to the
backend origin and allow that UI origin through `CORS_ORIGINS`.

Set a JWT signing secret before starting the server:

```bash
JWT_SECRET=replace-with-a-long-random-secret npm run dev
```

## Verification and CI

Run unit tests and compile the production TypeScript sources with:

```bash
npm run check
```

The API integration suite uses real MongoDB and Redis instances. It deliberately
refuses to start unless `INTEGRATION_TEST=true`, the MongoDB database name
contains `test`, and Redis database `15` is selected:

```bash
INTEGRATION_TEST=true \
MONGO_URI=mongodb://127.0.0.1:27017 \
MONGO_DB_NAME=sourcematch_local_test \
REDIS_HOST=127.0.0.1 REDIS_PORT=6379 REDIS_DB=15 \
npm run test:integration
```

Integration coverage exercises authentication, permissions, tenant-isolated
requirements, BullMQ submission, and immediate session revocation through the
real HTTP API. Test records, queue jobs, and Redis keys are removed afterward.

GitHub Actions runs unit tests, the TypeScript build, the integration suite with
MongoDB 8 and Redis 7 service containers, `npm audit` at high severity, and a
complete production Docker image build. Workflow permissions are read-only and
concurrent runs on an outdated branch revision are cancelled.

## 1. Manufacturer Data Scraping

**Manufacturer Website** -> **Web Scraper** -> **Raw Website Data** -> **Normalization** -> **Structured Manufacturer Profile** -> **MongoDB**

* **Responsible Crawling** — Respects `robots.txt`, discovers sitemaps, and caches crawl rules.
* **Adaptive Scraping** — Uses fast HTTP requests first and browser rendering only when necessary.
* **Handling Hidden HTML Text** — After visiting manufacturer webpages, the scraper waits briefly for late-rendered content and scans raw HTML/navigation structures (including dropdown menus) for capability evidence.
* **Smart Retries** — Handles temporary failures and rate limits automatically.
* **Rate-Limit Recovery** — Defers throttled websites and retries them later.
* **Crash Recovery** — Restores scraping jobs interrupted by worker crashes.

**BullMQ + Redis** manage background jobs and allow multiple workers to process tasks concurrently.

---

## 2. Data Normalization

**Raw Website Data** -> **Parsed Data** -> **AI Normalized Data** -> **MongoDB**

Additional processing improves data quality:

* **Smart Normalization** — Learns synonyms so different manufacturer wording maps to the same capabilities.
* **Social Enrichment** — Uses manufacturer social profiles to fill missing company data.
* **Data Cleanup** — Removes values such as `unknown`, `n/a`, and `not provided`.
* **Certification Detection** — Extracts certifications and relevant information from images.

---

## 3. Manufacturer Matching

**User Requirement** -> **Matching Queue** -> **Filter Manufacturers** -> **Score Candidates** -> **Rank Best Matches** -> **Store Results + Notify User**

**BullMQ + Redis** manage background jobs and allow multiple workers to process tasks concurrently.

### Hard Filters

Manufacturers that do not meet essential requirements are removed based on:
* Geography
* Product category
* OTC capability
* Minimum order quantity

### Soft Scoring

Remaining manufacturers are ranked based on:
* Certifications
* Manufacturing formats
* Production capacity
* Product capabilities
* Overall compatibility

---

## 5. Automatic Rematching

**New Manufacturer Data** -> **Rematching Engine** -> **Existing Requirements Checked** -> **New Match Found** -> **User Notification**

---

## 6. Notifications

The notification system includes:
* **New Match Alerts** — Notifies users when new relevant manufacturers are found.
* **Idempotent Notifications** — Prevents duplicate alerts for the same user, requirement, and manufacturer.
* **Unread Counts** — Tracks unseen notifications.
* **Mark as Read State** — Supports read-state tracking for notifications.
* **Mark All as Read** — Quickly clears unread notifications.

---

## 7. Performance & Reliability

* **Cursor Pagination** — Efficiently loads large datasets without expensive page offsets.
* **Health Monitoring** — Verifies MongoDB and Redis availability before the service is considered ready.
* **Queue-Based Processing** — Heavy operations do not block API requests.
* **Independent Scaling** — Scraping, matching, and API infrastructure can scale separately.
* **Failure Recovery** — Interrupted and rate-limited jobs are automatically recovered.

---

## 8. Security & API Protection

SourceMatch includes multiple security layers:

* **JWT Authentication** — Secure user sessions with individually revocable tokens.
* **Google & GitHub OAuth** — Secure external authentication.
* **Permission-Based Access** — Protects routes based on user permissions.
* **Redis Rate Limiting** — Prevents excessive API usage.
* **Request-Size Protection** — Rejects oversized API payloads before they can affect the service.
* **Consistent API Errors** — Returns a stable JSON error format across the backend.
* **Secure Password Hashing** — Protects stored credentials.
* **Login Protection** — Temporarily locks accounts after repeated failed attempts.
* **Secure Password Recovery** — Uses one-time expiring reset tokens.
* **CORS Protection** — Restricts access to approved application origins.

---

### API Server

Handles:

* Authentication
* Requirements
* Manufacturer data
* Match results
* Notifications

## Authentication API

### Username and password

Create an account with `POST /auth/signup`:

```bash
curl -X POST http://localhost:8080/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"username":"Example User","email":"user@example.com","password":"a-long-unique-password"}'
```

The username must be 3–50 characters and may contain letters, numbers, spaces,
`.`, `_`, and `-`. Passwords must be 12–128 characters. Passwords are salted
and hashed with scrypt and are never returned or stored as plaintext. Email is
required for password accounts and is not treated as verified.

Log in with `POST /auth/login`:

```bash
curl -X POST http://localhost:8080/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"a-long-unique-password"}'
```

Login failures use a generic response to avoid revealing whether an account
exists. Five failed attempts temporarily lock password login for that account.

### Password recovery

Request a password-reset link with `POST /auth/password-reset/request`:

```bash
curl -X POST http://localhost:8080/auth/password-reset/request \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'
```

Complete the password reset with `POST /auth/password-reset/complete`:

```bash
curl -X POST http://localhost:8080/auth/password-reset/complete \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","token":"RESET_TOKEN","password":"new-long-unique-password"}'
```

Reset tokens are one-time-use and time-limited. A successful reset revokes all
active sessions for that user.

### Google and GitHub OAuth

Register OAuth applications with these callback URLs:

```text
http://localhost:8080/auth/oauth/google/callback
http://localhost:8080/auth/oauth/github/callback
```

Then configure `OAUTH_BASE_URL`, `OAUTH_SUCCESS_URL`, and each provider's client
ID and secret using `.env.example`. Begin authorization by navigating the
browser to either:

```text
GET /auth/oauth/google/start
GET /auth/oauth/github/start
```

The server validates a single-use state value, uses PKCE, exchanges the
authorization code server-side, and requires a verified provider email. After
the callback it redirects to `OAUTH_SUCCESS_URL` with a short-lived, single-use
handoff code. The frontend exchanges that code through `POST
/auth/oauth/complete`; bearer tokens are not placed in redirect URLs.

Accounts from different identity providers are not automatically merged based
only on matching email addresses. This intentionally avoids email-based account
takeover; explicit, authenticated account linking can be added later if needed.

### Sessions and optional external IdP exchange

Successful signup, login, and OAuth completion return a one-hour SourceMatch
session:

`POST /auth/exchange` remains available when the consuming application already
has its own OAuth/OIDC identity provider. Exchange that provider's verified JWT
for a SourceMatch session:

```bash
curl -X POST http://localhost:8080/auth/exchange \
  -H "Content-Type: application/json" \
  -d '{"identityToken":"OIDC_ID_TOKEN"}'
```

Successful response:

```json
{
  "success": true,
  "token": "JWT_TOKEN",
  "user": {
    "id": "MONGODB_USER_ID",
    "username": "Verified User",
    "role": "user",
    "permissions": ["requirements:read", "requirements:write", "matching:read", "manufacturers:read", "catalog:submit"]
  },
  "expiresAt": "2026-08-18T12:00:00.000Z"
}
```

Configure `OIDC_ISSUER`, `OIDC_AUDIENCE`, and the provider's explicit
`OIDC_JWKS_URL`. Tokens are checked for signature, key ID, asymmetric algorithm,
issuer, audience, expiry, and verified email when an email claim is present.
The server does not perform discovery from a user-controlled issuer URL.

The only current role is `user`. Its explicit permissions are enforced at each
protected route with `requirePermission`. SourceMatch JWTs contain a random
session ID, while MongoDB stores only its SHA-256 hash. Every authenticated
request checks that the session is present, unexpired, and not revoked.

Use `POST /auth/logout` to revoke the current bearer token and
`POST /auth/logout-all` to revoke every session for the current user. `GET
/auth/me` returns the authenticated identity, role, and permissions.

## Match notifications

When a previously evaluated requirement gains a manufacturer during a later
scrape-triggered rematch, the server creates one persistent, deduplicated
notification for that user, requirement, and manufacturer. Initial requirement
matching does not create notifications.

`GET /notifications` returns the latest 30 notifications and `unreadCount`.
`POST /notifications/read-all` marks the authenticated user's notifications as
read. The showcase UI polls every 10 seconds and displays an unread badge,
notification history, and an in-app toast.

Routes can be protected by importing and applying `validateJwt`:

```ts
router.get("/private", validateJwt, requirePermission("requirements:read"), (req, res) => {
  res.json({ user: req.user });
});
```

Protected endpoints expect the token in the `Authorization: Bearer JWT_TOKEN`
header. Missing, invalid, expired, and revoked tokens return HTTP `401`.
Authenticated users without the required permission receive HTTP `403`.

## Requirements API

### `POST /requirements`

The requirements endpoint is JWT-protected. Its `userId` is taken from the JWT
and stored as an `ObjectId` referencing the user in the `users` collection. A
client-provided `userId` is never used.

Request fields:

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `productName` | Yes | string | Name of the product to source |
| `quantity` | Yes | positive number | Requested amount |
| `unit` | No | string | Quantity unit, such as `pieces` or `kg` |
| `description` | No | string | Additional product details |
| `specifications` | No | object | Product-specific properties |
| `targetPrice` | No | non-negative number | Desired price |
| `currency` | No | three-letter string | Currency code such as `USD` |
| `requiredBy` | No | date string | Requested delivery/need-by date; must be today or later |
| `matchingCriteria` | No | object | Hard-filter and soft-scoring preferences described below |

`matchingCriteria` supports:

| Field | Matching stage | Type | Compared with scraped-data fields |
| --- | --- | --- | --- |
| `geography` | Hard filter | string array | HQ city/state/country, region, metro, facility locations |
| `categories` | Hard filter | string array | `categories`, `subcategories` |
| `otcRequired` | Hard filter | boolean | `does_otc_drug_products`, `otc_monograph_capable` |
| `moqBands` | Hard filter | string array | `moq_band` |
| `certifications` | Soft score (weight 40) | string array | Aggregate and individual GMP, ISO, FDA, MoCRA, organic, clean, cruelty-free, vegan and related certification fields |
| `formats` | Soft score (weight 35) | string array | `formats` |
| `requiredAnnualCapacity` | Soft score (weight 25) | positive number | `annual_units_capacity` |

These are the complete matching inputs. Unknown `matchingCriteria` fields are
rejected instead of being silently ignored. Product name, quantity, unit, and
description remain requirement metadata but do not filter or score candidates.
Legacy optional metadata such as specifications, target price, and required-by
date may still be stored through the API, but does not participate in matching.
Soft-score weights are normalized over only the requested factors.

Hard filters determine eligibility; passing them is never presented as a
perfect fit. `eligibility.status` reports the gate separately from `fitScore`.
When no soft factor can be evaluated, `fitScore` is `null` and the UI shows
`Eligible` instead of `100%`. Soft criteria rank eligible manufacturers by
weighted overlap or capacity fit. Manufacturers with an evaluated `0%` soft
score are omitted from API results and persistence; eligible manufacturers with
no applicable soft score remain visible as `Eligible`.

Each match also includes `evidenceConfidence` (0–100), freshness status and
last-confirmed date, plus criterion-level evaluations. Criterion states are
`confirmed`, `missing`, `contradictory`, or `inferred`, allowing clients to
distinguish verified compatibility from absent or model-inferred evidence.
The result-set-level `hardFilterPassedCount` and `ineligibleCount` report the
eligibility outcome across every evaluated candidate.
Field mappings, aliases, weights, and result limits are centralized in
`src/matching/config.ts`; request and result contracts are in
`src/matching/types.ts`.

Explicitly classified non-manufacturer entities (brands, ingredient suppliers,
packaging vendors, distributors, brokers, and agencies) are excluded from
results. Records classified as contract manufacturers or not yet classified
remain eligible for detailed matching.

### Certification image OCR

The crawler collects certification image filenames, alt text, titles, and page
context. Up to five likely certification badges are sent to Groq vision OCR in
sequential requests of at most three images, so pixel-only GMP, ISO, organic, clean, cruelty-free, vegan,
and similar badges can contribute evidence during normalization. Configure the
vision model with `CERTIFICATION_OCR_MODEL` (default `qwen/qwen3.6-27b`) or set
`CERTIFICATION_OCR_ENABLED=false` to disable external image processing. OCR is
best-effort: an unavailable vision service is logged and does not fail the
manufacturer scrape.

Normalized manufacturers also contain a versioned `search` object used by
indexed MongoDB hard-filter and product-relevance queries. Existing scraped
documents are backfilled in small batches at startup, while newly scraped
documents receive these fields before being stored. Candidate selection ranks
normalized product-term overlap first, then scrape freshness, then stable ID;
it is therefore deterministic rather than dependent on MongoDB's natural
ordering. Results report `candidateCount` and `retrievalTruncated` whenever the
configured evaluation cap reduces the candidate set.

```bash
curl -X POST http://localhost:8080/requirements \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "productName": "Stainless steel bolts",
    "quantity": 1000,
    "unit": "pieces",
    "description": "Mineral sunscreen cream",
    "matchingCriteria": {
      "geography": ["United States"],
      "categories": ["Skincare"],
      "otcRequired": true,
      "moqBands": ["1,000-4,999"],
      "certifications": ["ISO 22716", "cGMP"],
      "formats": ["Cream", "Lotion"],
      "requiredAnnualCapacity": 500000
    }
  }'
```

Successful requests return HTTP `202` as soon as the requirement is stored and
its matching job is queued. Manufacturer matching does not block this request:

```json
{
  "success": true,
  "requirement": {
    "id": "MONGODB_REQUIREMENT_ID",
    "userId": "MONGODB_USER_ID",
    "productName": "Stainless steel bolts",
    "quantity": 1000,
    "status": "open",
    "matchingStatus": "pending",
    "createdAt": "2026-08-14T00:00:00.000Z",
    "updatedAt": "2026-08-14T00:00:00.000Z"
  },
  "matching": {
    "status": "pending"
  }
}
```

The `requirement-matching` BullMQ workers load the saved requirement, calculate
the ranked manufacturers, upsert the `matching` collection, and update the
requirement's `matchingStatus`, `matchCount`, and matching timestamps. Configure
worker concurrency with `MATCHING_WORKERS` (default `2`). Queue submission
failures do not lose the requirement; scheduled reconciliation picks it up.

When at least one manufacturer matches, the ranked result set is also stored in
the MongoDB `matching` collection. It contains the authenticated user's ID and
username, the requirement ID, the requirement's product and matching criteria,
the ranked matches, evaluation counts, and timestamps. Empty match sets are not
stored.

When a manufacturer is inserted or updated, its normalized hard-filter fields
select only potentially affected open requirements. Their deterministic BullMQ
jobs are deduplicated and recalculated in the background. This covers
requirements submitted before scraped manufacturers existed without performing
a full requirement-by-manufacturer rescan. A reconciliation pass at startup and
every 15 minutes recovers pending, failed, or stale processing requirements;
override its interval (minimum 10 seconds) with
`REQUIREMENT_REMATCH_INTERVAL_MS`.

Scraping uses a ten-minute BullMQ job lock and renews it at least once per
minute. This prevents long crawls from losing job ownership. Override the lock
duration (minimum 30 seconds) with `SCRAPE_JOB_LOCK_DURATION_MS`. Requirement
reconciliation runs after BullMQ marks scraping complete, so matching cannot
delay job completion or cause a missing-lock error. Late lock-manager events are
checked against Redis job state: races for already completed or failed jobs are
reported as harmless warnings, while lock failures for non-terminal jobs remain
errors requiring attention.

### `GET /matching`

Returns all stored matching result sets belonging to the authenticated user,
newest first. The server always derives the user ID from the JWT; the endpoint
does not accept a username or user ID query parameter.

Results are cursor-paginated. Pass `limit` from `1` to `100` (default `50`) and
send the returned `page.nextCursor` as `before` to request the next page.

```bash
curl http://localhost:8080/matching \
  -H "Authorization: Bearer YOUR_TOKEN"
```

Successful response:

```json
{
  "success": true,
  "matching": [
    {
      "id": "MONGODB_MATCHING_ID",
      "userId": "MONGODB_USER_ID",
      "username": "test-user",
      "requirementId": "MONGODB_REQUIREMENT_ID",
      "productName": "Stainless steel bolts",
      "quantity": 1000,
      "matches": [
        {
          "manufacturerId": "MONGODB_MANUFACTURER_ID",
          "companyName": "Example Manufacturer",
          "percentage": 83,
          "reasons": ["Matched geography: united states"],
          "matchedFields": ["geography"]
        }
      ],
      "evaluatedCount": 50,
      "hardFilterPassedCount": 8,
      "createdAt": "2026-08-14T00:00:00.000Z",
      "updatedAt": "2026-08-14T00:00:00.000Z"
    }
  ]
}
```

### `GET /requirements`

Returns all requirements belonging to the authenticated user, newest first.
This includes matching status, match count, product details, specifications, and
matching criteria, allowing clients to display completed requirements that have
no manufacturer matches. It uses the same `limit` and `before` pagination as
`GET /matching`.

```bash
curl http://localhost:8080/requirements \
  -H "Authorization: Bearer YOUR_TOKEN"
```

## Queue a website for scraping

```bash
curl -X POST "http://localhost:8080/url?url=https%3A%2F%2Fexample.com" \
  -H "Authorization: Bearer YOUR_TOKEN"
```

URL submission is authenticated, rate-limited, deduplicated, and restricted to
public HTTP/HTTPS destinations on standard ports. DNS and every direct HTTP or
browser request are checked to prevent access to loopback, private, link-local,
and reserved networks. Configure per-minute login and URL submission limits
with `AUTH_RATE_LIMIT` and `URL_RATE_LIMIT`.

The crawler preserves first-party manufacturing, product, service, and
capability links found in header dropdowns, navigation menus, and footers. These
links receive priority over generic sitemap pages, are supplied to normalization
as capability evidence, and are stored in `scraped-data` as
`capabilityNavigationLinks`. Generic navigation actions such as Contact,
Careers, Learn More, and Schedule a Call are excluded from capability evidence.

## API reference (quick)

All protected endpoints require:

```text
Authorization: Bearer JWT_TOKEN
```

### Auth

* `POST /auth/signup`
* `POST /auth/login`
* `POST /auth/password-reset/request`
* `POST /auth/password-reset/complete`
* `POST /auth/exchange`
* `GET /auth/oauth/google/start`
* `GET /auth/oauth/github/start`
* `GET /auth/oauth/:provider/callback`
* `POST /auth/oauth/complete`
* `GET /auth/me`
* `POST /auth/logout`
* `POST /auth/logout-all`

### Requirements and matching

* `POST /requirements`
* `GET /requirements?limit=50&before=<cursor>`
* `PATCH /requirements/:id`
* `DELETE /requirements/:id`
* `GET /matching?limit=50&before=<cursor>`

### Manufacturer data and scraping

* `POST /url?url=<encoded-url>`
* `GET /scraped-data?limit=50&before=<cursor>`
* `GET /scraped-data/:id/summary`

### Notifications

* `GET /notifications`
* `POST /notifications/read-all`

### Health

* `GET /health/live`
* `GET /health/ready`

## Start with Docker

Build the image:

```bash
docker build -t scraper-server .
```

Run the container:

```bash
docker run --rm -p 8080:8080 scraper-server
```
