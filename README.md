# Meritly

**Tagline:** Connecting kindness. Delivering warmth.

Meritly is a responsive humanitarian winter donation and logistics platform connecting **Donors**, **Volunteers**, **Collection Centre Managers**, **Shelter Managers**, and **Administrators** to collect, match, reserve, and deliver blankets, jackets, and winter essentials—supporting both **doorstep donor-to-shelter direct delivery** and **collection centre hub workflows**.

---

## 1. Problem Statement

Winter relief drives frequently face:
- Unorganized doorstep donation requests and delayed collections.
- Unequal distribution of blankets and winter clothing across shelters.
- Duplicate volunteer pickup claims causing wasted courier trips.
- Inaccurate inventory counts when pledges are confused with verified stock.
- Changing shelter requirements and stalled reservations.
- Lack of transparency and verification between pickup and shelter receipt.

## 2. Proposed Solution

Meritly introduces:
1. **Strict Inventory Conservation**: Doorstep pledges stay separate from verified centre inventory (`available + reserved + inTransit + delivered + damaged + lost === totalVerified`).
2. **Explainable Deterministic Matching**: Normalized scoring across Urgency (40%), Unmet Demand (30%), Haversine Proximity (20%), and Waiting Time (10%), configurable by admins.
3. **Concurrency-Safe Volunteer Dispatch**: DynamoDB conditional writes guarantee that simultaneous volunteer claims yield exactly one winner (`200 OK`) and `409 Conflict` for others.
4. **Dual OTP Verification**: Keyed HMAC-SHA256 hashed 6-digit OTPs with expiry and attempt limits (`max 5`) verify both donor/centre handoff and shelter receipt.
5. **Privacy-First Address Protection**: Exact donor street addresses and phone numbers are redacted before volunteer claim and after delivery completion.

---

## 3. AWS Architecture (Strict 3-Service Stack)

Meritly uses **only** these three AWS application services:
1. **AWS Amplify Hosting** — Hosts the React + Vite frontend (`amplify.yml`, SPA rewrites).
2. **AWS Lambda (Function URL)** — Runs the modular Node.js 22 TypeScript REST API (`blanket-run-api`, bundled via `esbuild`, HTTPS + restricted CORS).
3. **Amazon DynamoDB** — On-demand NoSQL database across 16 purpose-built tables with GSIs, TTLs, and `TransactWriteItems`.

*No Amazon Cognito, API Gateway, S3, SNS, SES, EventBridge, Location Service, or Bedrock are used.*

See [docs/architecture.md](./docs/architecture.md) for system diagrams and database schemas.

---

## 4. Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, React Hook Form + Zod, Lucide React, Recharts, and address-only pickup/delivery workflows.
- **Backend:** Node.js 22, TypeScript, AWS Lambda Function URL handler, AWS SDK v3 (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`), `jose` JWT, `bcryptjs`, Zod, Node.js `crypto`.

---

## 5. DynamoDB Schema (16 Tables)

1. `blanket-users` (`userId` PK; GSIs: `by-email`, `by-role`, `by-approval-status`)
2. `blanket-email-index` (`email` PK — transactional email uniqueness enforcement)
3. `blanket-sessions` (`sessionId` PK; GSI: `by-user`, TTL: `expiresAtEpoch`)
4. `blanket-addresses` (`addressId` PK; GSI: `by-user`)
5. `blanket-donations` (`donationId` PK; GSIs: `by-donor`, `by-centre`, `by-status`)
6. `blanket-shelters` (`shelterId` PK; GSIs: `by-manager`, `by-status`)
7. `blanket-centres` (`centreId` PK; GSIs: `by-manager`, `by-status`)
8. `blanket-requirements` (`requirementId` PK; GSIs: `by-shelter`, `by-active-category`)
9. `blanket-inventory` (`centreId` PK, `category` SK; GSIs: `by-category`, `by-all`)
10. `blanket-allocations` (`allocationId` PK; GSIs: `by-requirement`, `by-donation`, `by-centre`, `by-all`)
11. `blanket-deliveries` (`taskId` PK; GSIs: `by-status`, `by-volunteer`, `by-shelter`, `by-donation`, `by-all`)
12. `blanket-transactions` (`ledgerKey` PK, `createdAtTxId` SK; GSI: `by-category` — append-only ledger)
13. `blanket-notifications` (`userId` PK, `createdAtNotifId` SK)
14. `blanket-audit-logs` (`logPartition` PK, `createdAtAuditId` SK; GSI: `by-actor`)
15. `blanket-idempotency` (`idempKey` PK, TTL: `ttl`)
16. `blanket-settings` (`settingKey` PK)

---

## 6. Authentication Design

- **Passwords**: `bcryptjs` (salt cost 10).
- **Unique Emails**: `TransactWriteItems` across `blanket-email-index` and `blanket-users`.
- **Tokens**: Short-lived HMAC-SHA256 JWT access tokens (`15m`) + rotating hashed refresh tokens (`7d`) stored in `blanket-sessions` with reuse-detection revocation.
- **Role Governance**: Public registration allows `DONOR`, `VOLUNTEER`, `COLLECTION_MANAGER`, and `SHELTER_MANAGER` only (`ADMIN` is initialized privately via `scripts/create-admin.mjs`). Centre and shelter managers require `ADMIN` approval.

---

## 7. Allocation Engine & Haversine Distance

```
Priority Score =
  0.40 × Urgency Score +
  0.30 × Unmet Demand Score +
  0.20 × Proximity Score +
  0.10 × Waiting Time Score
```

All inputs are normalized to `[0, 100]`. Weights are configurable via `PATCH /api/v1/admin/settings` and must sum to `1.00`.

Donors, volunteers, collection centres, and shelters operate using structured street addresses (house/building number, street, area, city, district, state, PIN code, and landmark). When optional coordinates are omitted, the proximity score defaults neutrally (`50/100`) without inventing coordinates.

---

## 8. Concurrency Control

- **Task Claims**: Conditional `Update` requires `#status = :available AND attribute_not_exists(volunteerId) AND version = :expectedVersion`. Simultaneous claims yield one `200 OK` and one `409 Conflict`.
- **Reservations**: `TransactWriteItems` atomically validates pledged/available stock and outstanding shelter demand, updates inventory/requirement versions, creates allocation + delivery task + ledger transaction + idempotency record. Transient conflicts retry with bounded exponential backoff + jitter.

---

## 9. Local Development

```bash
# Install dependencies across workspaces
npm install

# Option A: Start both backend (port 4000) and frontend (port 5173) together
npm run dev

# Option B: Run in two separate terminals
npm run dev:backend
npm run dev:frontend
```

### Environment Variables

**Backend (`backend/.env`):**
- `NODE_ENV=development` (`production` in AWS Lambda)
- `PORT=4000`
- `STORAGE_MODE=local` (`aws` in AWS Lambda — `local` is rejected in `production`)
- `AWS_REGION=ap-south-1`
- `TABLE_PREFIX=blanket-dev-` (`blanket-test-` for testing, `blanket-prod-` for production)
- `JWT_SECRET=<min-32-char-secret>`
- `JWT_REFRESH_SECRET=<min-32-char-secret>`
- `OTP_SECRET=<min-32-char-secret>`
- `FRONTEND_URL=http://localhost:5173`

**Frontend (`frontend/.env`):**
- `VITE_APP_NAME=Meritly`
- `VITE_API_URL=https://<your-lambda-function-url>` (or omit in local dev to use Vite `/api` proxy)
- `VITE_AWS_REGION=ap-south-1`

---

## 10. Production AWS Deployment

See the complete step-by-step production deployment guide in [deploy.md](./deploy.md).

Summary of the deployment scripts:
1. `TABLE_PREFIX=blanket-prod- node scripts/create-tables.mjs` — Provisions all 16 DynamoDB tables with on-demand billing, encryption at rest, deletion protection, PITR, GSIs, and TTLs.
2. `TABLE_PREFIX=blanket-prod- node scripts/cleanup-test-data.mjs` — Safe dry-run scan for any legacy test/demo records (`--confirm` to delete).
3. `TABLE_PREFIX=blanket-prod- node scripts/create-admin.mjs` — Interactive hidden-password initialization of the initial `ADMIN` account.
4. `node scripts/deploy-lambda.mjs` — Validates secrets/CORS, builds TypeScript, bundles via `esbuild`, updates `blanket-run-api` Lambda + Function URL, and verifies `/health`.

---

## 11. Testing Instructions

```bash
# Lint & typecheck backend + frontend
npm run lint
npm run typecheck

# Run backend unit + integration/concurrency tests (Vitest)
npm test

# Bundle backend Lambda artifact with esbuild
npm --workspace=backend run bundle

# Build frontend production bundle
npm run build

# Run Playwright E2E suite (desktop + mobile Pixel 7 viewports)
npm run test:e2e
```

---

## 12. Known Limitations & Future Improvements

- **Known Limitations:** Distances default to neutral proximity scoring (`50/100`) when optional coordinates are absent; `InMemoryRateLimiter` resets per Lambda container recycle; no external email/SNS/S3/map-tile services are used.
- **Future Improvements:** DynamoDB-backed distributed rate limiting, scheduled cold-wave priority weight presets, and offline PWA caching for field volunteers.

See [deploy.md](./deploy.md), [docs/api.md](./docs/api.md), and [docs/demo-walkthrough.md](./docs/demo-walkthrough.md).
