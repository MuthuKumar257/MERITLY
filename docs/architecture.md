# Meritly — System Architecture

## 1. Strict 3-Service AWS Topology

```mermaid
flowchart LR
    User["Donors, Volunteers, Centre & Shelter Managers, Admins"] --> Amplify["AWS Amplify Hosting (React + Vite)"]
    Amplify -->|"HTTPS REST JSON + JWT"| Lambda["AWS Lambda Function URL (blanket-run-api, Node.js 22)"]
    Lambda -->|"AWS SDK v3 (TransactWriteItems, Conditional Writes, GSI Queries)"| DDB["Amazon DynamoDB (16 blanket-* Tables)"]
```

Only three AWS application services are provisioned:
1. **AWS Amplify Hosting** (`amplify.yml`)
2. **AWS Lambda Function URL** (`blanket-run-api`, x86_64, 512MB, 30s timeout, bundled via `esbuild`)
3. **Amazon DynamoDB** (`blanket-users`, `blanket-email-index`, `blanket-sessions`, `blanket-addresses`, `blanket-donations`, `blanket-shelters`, `blanket-centres`, `blanket-requirements`, `blanket-inventory`, `blanket-allocations`, `blanket-deliveries`, `blanket-transactions`, `blanket-notifications`, `blanket-audit-logs`, `blanket-idempotency`, `blanket-settings`)

## 2. Backend Module Layout

```
backend/src/
  handler.ts          # AWS Lambda Function URL entry point
  localServer.ts      # Node HTTP local dev server sharing apiRouter
  app.ts              # Dependency container & service wiring
  routes/             # apiRouter.ts (HTTP routing, CORS, auth, rate limit, error mapping)
  controllers/        # Request validation (Zod) + HTTP response formatting
  services/           # Transactional business logic & RBAC
  repositories/       # 16-table schemas, DynamoDB adapter + in-memory parity engine
  middleware/         # JWT verification & in-memory IP rate limiter
  algorithms/         # Haversine (6371km), 4-weight priority scoring, nearest-neighbor
  schemas/            # Reusable Zod schemas
  utils/              # bcryptjs/HMAC crypto, cursor pagination, structured logger
```

## 3. Atomic Delivery & Inventory State Flow

- **Pledged donations** (`DIRECT_SHELTER_DELIVERY`) remain separate from collection centre inventory until pickup OTP verification (`verify-pickup`), where verified items move into `DIRECT_<centre>` `inTransitQty` and decrement `pledgedQty`.
- **Collection centre drop-offs** increase `availableQty` only when verified via `POST /api/v1/donations/:id/verify` using an idempotency key.
- **Reservations** store `reservationExpiresAt`. Stale `RESERVED` allocations can be released safely via `POST /api/v1/admin/cleanup-reservations` without affecting `IN_TRANSIT` tasks.
