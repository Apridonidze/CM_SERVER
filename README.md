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

## Authentication API

### Username and password

Create an account with `POST /auth/signup`:

```bash
curl -X POST http://localhost:8080/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"username":"example-user","email":"user@example.com","password":"a-long-unique-password"}'
```

The username must be 3–50 characters and may contain letters, numbers, `.`,
`_`, and `-`. Passwords must be 12–128 characters. Passwords are salted and
hashed with scrypt and are never returned or stored as plaintext. Email is
optional for password accounts and is not treated as verified.

Log in with `POST /auth/login`:

```bash
curl -X POST http://localhost:8080/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"example-user","password":"a-long-unique-password"}'
```

Login failures use a generic response to avoid revealing whether an account
exists. Five failed attempts temporarily lock password login for that account.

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
| `requiredBy` | No | date string | Desired delivery date |
| `matchingCriteria` | No | object | Hard-filter and soft-scoring preferences described below |

`matchingCriteria` supports:

| Field | Matching stage | Type | Compared with scraped-data fields |
| --- | --- | --- | --- |
| `geography` | Hard filter | string array | HQ city/state/country, region, metro, facility locations |
| `categories` | Hard filter | string array | `categories`, `subcategories` |
| `serviceModels` | Hard filter | string array | Private label, tech transfer, reformulation, reverse engineering, custom formulation, fill/finish, turnkey |
| `processes` | Hard filter | string array | Emulsion, anhydrous, hot/cold process, aerosol, BOV, powder, two-phase, color matching, encapsulation, sheet mask |
| `otcMonographs` | Hard filter | string array | `otc_monographs_handled` |
| `otcRequired` | Hard filter | boolean | `does_otc_drug_products`, `otc_monograph_capable` |
| `moqBands` | Hard filter | string array | `moq_band` |
| `formulaIpOwnership` | Hard filter | string array | `formula_ip_ownership` |
| `regulatorySupportRequired` | Hard filter | boolean | `offers_regulatory_support` |
| `warehousing3plRequired` | Hard filter | boolean | `offers_warehousing_3pl` |
| `emergingBrandsRequired` | Hard filter | boolean | Emerging-brand and indie-friendly fields |
| `minFacilityCount` | Hard filter | positive integer | `facility_count` |
| `overseasFacilitiesAllowed` | Hard filter when false | boolean | `has_overseas_facilities` |
| `certifications` | Soft score (weight 40) | string array | Aggregate and individual GMP, ISO, FDA, MoCRA, organic, clean, cruelty-free, vegan and related certification fields |
| `formats` | Soft score (weight 35) | string array | `formats` |
| `testingCapabilities` | Soft score (weight 25) | string array | PET, stability, SPF, compatibility, clinical, analytical and lab capabilities |
| `sustainability` | Soft score (weight 20) | string array | RSPO/FSC sourcing, PCR/recyclable/refillable packaging and facility ESG fields |
| `specialties` | Soft score (weight 20) | string array | Actives, natural/organic, clean standards, difficult chemistry and innovation fields |
| `brandTiers` | Soft score (weight 15) | string array | Indie, masstige, prestige, mass, professional and medical positioning |
| `channels` | Soft score (weight 15) | string array | DTC, retail, drug, grocery, salon, spa, medical and hospitality channels |
| `retailerExperience` | Soft score (weight 15) | string array | Retailer compliance and named retailer experience |
| `requiredAnnualCapacity` | Soft score (weight 25) | positive number | `annual_units_capacity` |

The main product brief also participates in matching. `productName` and
`description` are compared with normalized manufacturer categories,
subcategories, formats, processes, services, and capability text. A
manufacturer with no evidence for the requested product is excluded.
`specifications` are scored against normalized product, process, packaging,
service, and certification capabilities.

The requested `quantity` is checked against published numeric MOQ and maximum
batch limits; a known incompatible limit excludes the manufacturer. `requiredBy`
is compared with a published typical lead time. `targetPrice` is compared when
structured unit-price evidence exists. Missing lead-time or price evidence is
shown in the match reasons and does not silently count as either a pass or a
failure. Soft-score weights are normalized over only the factors for which both
a requirement and manufacturer evidence are available.

Hard filters determine eligibility; passing them is never presented as a
perfect fit. `eligibility.status` reports the gate separately from `fitScore`.
When no soft factor can be evaluated, `fitScore` is `null` and the UI shows
`Eligible` instead of `100%`. Soft criteria score the remaining manufacturers
by weighted overlap or capacity fit. A scored manufacturer whose fit is `0%`
is excluded, while an eligible unscored manufacturer remains visible.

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
context. Likely certification badges are also sent in batches of at most five
to Groq vision OCR so pixel-only GMP, ISO, organic, clean, cruelty-free, vegan,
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
    "description": "For outdoor construction",
    "specifications": { "size": "M8", "grade": "A4-80" },
    "targetPrice": 0.25,
    "currency": "USD",
    "requiredBy": "2026-10-01",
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

## Start with Docker

Build the image:

```bash
docker build -t scraper-server .
```

Run the container:

```bash
docker run --rm -p 8080:8080 scraper-server
```
