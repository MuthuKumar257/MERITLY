# Meritly — AWS Production Deployment Guide

This guide covers deploying **Meritly** (`blanket-run/`) to AWS using strictly three AWS application services: **AWS Amplify Hosting**, **AWS Lambda (Function URL)**, and **Amazon DynamoDB**.

---

## 1. Deployment Overview

```mermaid
flowchart LR
    Client["End Users (Donors, Volunteers, Centre & Shelter Managers, Admin)"] -->|"HTTPS (React + Vite SPA)"| Amplify["AWS Amplify Hosting"]
    Amplify -->|"HTTPS JSON + Bearer JWT"| FuncURL["AWS Lambda Function URL (HTTPS, Restricted CORS)"]
    FuncURL -->|"Invokes"| Lambda["AWS Lambda (meritly-prod-api, Node.js 22, x86_64)"]
    Lambda -->|"AWS SDK v3 (TransactWriteItems, Conditional Writes, GSI Queries)"| DDB["Amazon DynamoDB (16 meritly-prod-* Tables)"]
```

- **Frontend Hosting:** AWS Amplify Hosting (`amplify.yml`, `appRoot: frontend`, output `dist`, App ID `d2rv31ji34ohbs`, URL `https://main.d2rv31ji34ohbs.amplifyapp.com`).
- **Backend API:** AWS Lambda (`meritly-prod-api`, `index.handler` from `backend/dist/index.mjs` inside `backend/dist/function.zip`) exposed via Lambda Function URL (`https://mhyel342bnfsum4yqzzbrs3fnq0yduih.lambda-url.ap-south-1.on.aws/`).
- **Database:** Amazon DynamoDB on-demand (`PAY_PER_REQUEST`) across 16 tables prefixed by `TABLE_PREFIX` (`meritly-prod-`).
- **No other AWS application services** (no Cognito, API Gateway, S3, SNS, SES, EventBridge, Location Service, or Bedrock) are provisioned.

---

## 2. Prerequisites

- **AWS Account** with IAM permissions to manage DynamoDB tables/backups, IAM roles/policies, Lambda functions/Function URLs, and Amplify apps.
- **AWS CLI v2**
- **Node.js >= 22.0.0** and **npm**
- **Git** and a **GitHub repository**

### Verification & Installation Commands

**Windows PowerShell:**
```powershell
node --version   # Expect v22.x or newer
npm --version
git --version
aws --version    # Expect aws-cli/2.x
# If AWS CLI is missing:
winget install Amazon.AWSCLI
```

**Ubuntu (bash):**
```bash
node --version   # Expect v22.x or newer
npm --version
git --version
aws --version    # Expect aws-cli/2.x
# If AWS CLI v2 is missing:
curl "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o "awscliv2.zip"
unzip awscliv2.zip && sudo ./aws/install
```

**Active Production Region:** `ap-south-1` (Mumbai) — used consistently across DynamoDB, IAM, Lambda, and Amplify Hosting.

---

## 3. AWS Authentication

Use AWS CLI `aws login` (for the new AWS experience) or **AWS IAM Identity Center (SSO)** instead of creating long-lived IAM user or root access keys. Never create or use AWS root access keys.

```bash
aws --version
aws login --region ap-south-1 --profile meritly   # Or: aws configure sso
aws sts get-caller-identity --profile meritly
```

---

## 4. DynamoDB Setup

Meritly uses **16 DynamoDB tables** provisioned with `PAY_PER_REQUEST` (on-demand) billing, server-side encryption at rest (`SSESpecification`), deletion protection (for production), and Point-in-Time Recovery (PITR for production).

### Environment Prefixes
- **Development:** `meritly-dev-`
- **Testing:** `meritly-test-`
- **Production:** `meritly-prod-`

Integration tests in `backend/tests/integration/allScenarios.test.ts` refuse to run if `TABLE_PREFIX` contains `prod`.

### Table Inventory (`TABLE_PREFIX=meritly-prod-`)

| Table Name | Partition Key (`S`) | Sort Key (`S`) | Global Secondary Indexes | TTL Attribute | Purpose |
|---|---|---|---|---|---|
| `meritly-prod-users` | `userId` | — | `by-role` (`role` / `approvalStatusCreatedAt`) | — | User profiles, bcrypt hashes, roles, approval status |
| `meritly-prod-email-index` | `email` | — | — | — | Atomic unique email reservation via `TransactWriteItems` |
| `meritly-prod-sessions` | `sessionId` | — | `by-user` (`userId` / `createdAt`) | `expiresAtEpoch` | Hashed refresh tokens & revocation state |
| `meritly-prod-addresses` | `userId` | `addressId` | `by-addressId` (`addressId`) | — | Donor saved doorstep pickup addresses |
| `meritly-prod-donations` | `donationId` | — | `by-donor`, `by-centre`, `by-all` | — | Pledged & verified donations + schedules |
| `meritly-prod-shelters` | `shelterId` | — | `by-manager`, `by-status`, `by-all` | — | Shelter profiles & verification status |
| `meritly-prod-centres` | `centreId` | — | `by-manager`, `by-status`, `by-all` | — | Collection centre profiles & verification |
| `meritly-prod-requirements` | `requirementId` | — | `by-shelter`, `by-active`, `by-all` | — | Shelter item needs, urgency, outstanding counts |
| `meritly-prod-inventory` | `centreId` | `category` | `by-category`, `by-all` | — | Conserved physical stock balances |
| `meritly-prod-allocations` | `allocationId` | — | `by-requirement`, `by-donation`, `by-centre`, `by-all` | — | Priority allocations, breakdowns & expiry |
| `meritly-prod-deliveries` | `taskId` | — | `by-status`, `by-volunteer`, `by-shelter`, `by-donation`, `by-all` | — | Volunteer delivery tasks & OTP hashes |
| `meritly-prod-transactions` | `ledgerKey` | `createdAtTxId` | `by-category`, `by-all` | — | Append-only inventory mutation ledger |
| `meritly-prod-notifications` | `userId` | `createdAtNotifId` | — | — | In-app notifications per user |
| `meritly-prod-audit-logs` | `logPartition` | `createdAtAuditId` | `by-actor` (`actorId` / `createdAtAuditId`) | — | Security & administrative audit trail |
| `meritly-prod-idempotency` | `idempKey` | — | — | `ttl` | Replay/duplicate mutation protection |
| `meritly-prod-settings` | `settingKey` | — | — | — | Configurable allocation weights |

### Initialize Production Tables

**PowerShell:**
```powershell
$env:AWS_PROFILE="meritly"
$env:AWS_REGION="ap-south-1"
$env:TABLE_PREFIX="meritly-prod-"
node scripts/create-tables.mjs
```

**Ubuntu (bash):**
```bash
AWS_PROFILE=meritly AWS_REGION=ap-south-1 TABLE_PREFIX=meritly-prod- node scripts/create-tables.mjs
```

Verify table statuses:
```bash
aws dynamodb list-tables --region ap-south-1 --profile meritly --output table
aws dynamodb describe-table --table-name meritly-prod-users --region ap-south-1 --profile meritly --query "Table.[TableStatus,DeletionProtectionEnabled]"
```

---

## 5. Test Data Cleanup

If migrating an existing environment, inspect for legacy test or demonstration records using `scripts/cleanup-test-data.mjs`. It defaults to **dry-run mode**, uses paginated scans with throttling backoff, identifies records strictly via explicit test/demo identifiers (`isDemoData === true`, `usr_demo_*`, `ctr_demo_*`, `shl_demo_*`, `adr_demo_*`, `test_*`) and their dependency links, and never prints passwords, hashes, tokens, OTPs, or private addresses.

> **Backup Warning:** Confirm Point-in-Time Recovery (PITR) is active (`aws dynamodb describe-continuous-backups --table-name meritly-prod-users --region ap-south-1 --profile meritly`) before executing any `--confirm` deletion so you can recover from accidental data loss. Never truncate production tables.

**Dry-run (safe inspection):**
```powershell
node scripts/cleanup-test-data.mjs --profile meritly --region ap-south-1 --prefix meritly-prod-
```

**Execute deletion after reviewing the dry-run summary:**
```powershell
node scripts/cleanup-test-data.mjs --profile meritly --region ap-south-1 --prefix meritly-prod- --confirm
```

---

## 6. Administrator Creation

A fresh production deployment contains zero accounts. Initialize the single administrator account interactively (password input is hidden and validated for >= 12 characters with uppercase, lowercase, digit, and special character):

**PowerShell / Ubuntu:**
```bash
node scripts/create-admin.mjs --profile meritly --region ap-south-1 --prefix meritly-prod-
```

The script prevents duplicate administrators by checking `by-role` (`ADMIN`) and executes an atomic `TransactWriteCommand` across `meritly-prod-email-index` and `meritly-prod-users`. Do not store or hardcode administrator credentials in files.

---

## 7. Lambda Execution Role

Create `meritly-prod-lambda-role` (automatically created/synced by `scripts/deploy-lambda.mjs`, or created manually below).

**Trust Policy (`trust-policy.json`):**
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "lambda.amazonaws.com" },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

**Least-Privilege DynamoDB Policy (`ddb-policy.json`, replace `<REGION>` and `<ACCOUNT_ID>`):**
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:ConditionCheckItem"
      ],
      "Resource": [
        "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/meritly-prod-*",
        "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/meritly-prod-*/index/*"
      ]
    }
  ]
}
```

Attach `arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole` for Lambda CloudWatch execution logs (14-day retention configured by `deploy-lambda.mjs`).

---

## 8. Lambda Creation

- **Function Name:** `meritly-prod-api`
- **Runtime:** `nodejs22.x`
- **Handler:** `index.handler`
- **Architecture:** `x86_64`
- **Memory:** `512` MB
- **Timeout:** `30` seconds
- **Execution Role:** `meritly-prod-lambda-role`
- **Live Function URL:** `https://mhyel342bnfsum4yqzzbrs3fnq0yduih.lambda-url.ap-south-1.on.aws/`

See Section 9 for the automated build, ZIP packaging, Lambda create/update, and Function URL provisioning script.

---

## 9. Backend Build and Deployment

### Automated Deployment (`scripts/deploy-lambda.mjs` & `scripts/deploy-production.mjs`)

`scripts/deploy-lambda.mjs` builds, bundles, packages `backend/dist/function.zip`, creates or preserves cryptographic secrets in Lambda environment variables (never printed or committed), deploys `meritly-prod-api`, and verifies `/health`.

**PowerShell:**
```powershell
npm ci
npm.cmd run lint
npm.cmd test

node scripts/deploy-lambda.mjs `
  --profile meritly `
  --region ap-south-1 `
  --prefix meritly-prod- `
  --function-name meritly-prod-api `
  --role-name meritly-prod-lambda-role `
  --origins https://main.d2rv31ji34ohbs.amplifyapp.com
```

**Full Orchestrated Production Update:**
```powershell
node scripts/deploy-production.mjs --profile meritly --region ap-south-1 --manual-amplify
```

### Manual Steps Equivalent
```bash
npm --workspace=backend run build
npx esbuild backend/src/handler.ts --bundle --platform=node --target=node22 --format=esm --outfile=backend/dist/index.mjs --external:@aws-sdk/* --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);"
zip -j backend/dist/function.zip backend/dist/index.mjs
aws lambda update-function-code --function-name meritly-prod-api --zip-file fileb://backend/dist/function.zip --region ap-south-1 --profile meritly
aws lambda wait function-updated --function-name meritly-prod-api --region ap-south-1 --profile meritly
aws lambda get-function --function-name meritly-prod-api --query Configuration.LastUpdateStatus --region ap-south-1 --profile meritly
```

---

## 10. Lambda Function URL

- **Live Endpoint:** `https://mhyel342bnfsum4yqzzbrs3fnq0yduih.lambda-url.ap-south-1.on.aws/`
- **AuthType:** `NONE` (browser connectivity; every protected route enforces application-level JWT + RBAC + ownership checks in `apiRouter.ts`)
- **Resource Policy:** Both `lambda:InvokeFunctionUrl` (`lambda:FunctionUrlAuthType: NONE`) and `lambda:InvokeFunction` (`lambda:InvokedViaFunctionUrl: true`) for `Principal: "*"`
- **Invoke Mode:** `BUFFERED`
- **CORS (`url-cors.json`):**
  ```json
  {
    "AllowOrigins": ["https://main.d2rv31ji34ohbs.amplifyapp.com"],
    "AllowMethods": ["GET", "POST", "PATCH", "PUT", "DELETE"],
    "AllowHeaders": ["Authorization", "Content-Type", "Idempotency-Key", "X-Request-Id"],
    "MaxAge": 600
  }
  ```

> **Security Note:** CORS is a browser origin policy, **not authentication**. Every non-public endpoint under `/api/v1/*` requires a valid signed JWT verified against `meritly-prod-sessions` and `meritly-prod-users`.

---

## 11. Backend Environment Variables

| Variable | Required | Format / Example | Purpose |
|---|---|---|---|
| `NODE_ENV` | Yes | `production` | Enables strict production validation and disables local storage |
| `STORAGE_MODE` | Yes | `aws` | Forces Amazon DynamoDB (`local` throws fatal error in prod) |
| `AWS_REGION` | Yes | `ap-south-1` | DynamoDB AWS region |
| `TABLE_PREFIX` | Yes | `meritly-prod-` | Prefix for all 16 DynamoDB tables |
| `FRONTEND_URL` | Yes | `https://main.d2rv31ji34ohbs.amplifyapp.com` | Restricted CORS origin (no `*`) |
| `ALLOWED_ORIGINS` | Optional | Comma-separated HTTPS URLs | Overrides `FRONTEND_URL` if multiple origins are needed |
| `JWT_SECRET` | Yes | `openssl rand -hex 32` | HS256 access token signing secret (>= 32 chars) |
| `JWT_REFRESH_SECRET` | Yes | `openssl rand -hex 32` | HMAC-SHA256 refresh token hashing secret (>= 32 chars) |
| `OTP_SECRET` | Yes | `openssl rand -hex 32` | HMAC-SHA256 OTP hash & AES-GCM cipher secret (>= 32 chars) |
| `ACCESS_TOKEN_EXPIRY` | Optional | `15m` | Short-lived access token lifetime |
| `REFRESH_TOKEN_EXPIRY_DAYS` | Optional | `7` | Rotating refresh session lifetime in days |
| `OTP_EXPIRY_MINUTES` | Optional | `10` | Pickup OTP expiration window in minutes |
| `AUTH_RATE_LIMIT_MAX_REQUESTS` | Optional | `10` | Max auth attempts per window per IP/email |

---

## 12. API Verification

Replace `<FUNCTION_URL>` and placeholders before running. Do not run test data creation against production.

**Bash (curl):**
```bash
# 1. Health check
curl -sS https://<FUNCTION_URL>/health

# 2. Unauthorized check (expect HTTP 401)
curl -i -sS https://<FUNCTION_URL>/api/v1/auth/me

# 3. Login as initialized administrator
curl -sS -X POST https://<FUNCTION_URL>/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"<ADMIN_EMAIL>","password":"<ADMIN_PASSWORD>"}'

# 4. Authenticated profile (use returned accessToken)
curl -sS https://<FUNCTION_URL>/api/v1/auth/me \
  -H "Authorization: Bearer <ACCESS_TOKEN>"
```

**PowerShell:**
```powershell
Invoke-RestMethod -Uri "https://<FUNCTION_URL>/health"
$login = Invoke-RestMethod -Method Post -Uri "https://<FUNCTION_URL>/api/v1/auth/login" `
  -ContentType "application/json" `
  -Body '{"email":"<ADMIN_EMAIL>","password":"<ADMIN_PASSWORD>"}'
Invoke-RestMethod -Uri "https://<FUNCTION_URL>/api/v1/auth/me" `
  -Headers @{ Authorization = "Bearer $($login.data.accessToken)" }
```

---

## 13. GitHub Repository Setup

Verify `.gitignore` excludes `node_modules/`, `dist/`, `build/`, `.env`, `.env.*` (except `.env.example`), `*.zip`, `*.pem`, `*.key`, and `backend/data/`.

```bash
git init
git add .
git status     # Verify NO .env, ZIPs, or secrets are staged
git commit -m "Prepare Meritly production release"
git branch -M main
git remote add origin https://github.com/<your-org>/<your-repo>.git
git push -u origin main
```

---

## 14. Amplify Hosting Deployment

- **App Name:** `meritly`
- **App ID:** `d2rv31ji34ohbs`
- **Branch:** `main` (`PRODUCTION`)
- **Production URL:** `https://main.d2rv31ji34ohbs.amplifyapp.com`

### Option A — Automated CLI Deployment (`scripts/deploy-amplify.mjs --manual`)

Builds `frontend/dist` with `VITE_API_URL=https://mhyel342bnfsum4yqzzbrs3fnq0yduih.lambda-url.ap-south-1.on.aws`, configures SPA rewrites (`200` to `/index.html`), and publishes via `create-deployment` + `start-deployment`:

```powershell
node scripts/deploy-amplify.mjs `
  --profile meritly `
  --region ap-south-1 `
  --app-name meritly `
  --api-url https://mhyel342bnfsum4yqzzbrs3fnq0yduih.lambda-url.ap-south-1.on.aws `
  --manual
```

### Option B — Connecting GitHub Auto-Deploys (Optional)

If you want push-to-`main` auto-builds via [amplify.yml](./amplify.yml), open **AWS Console -> AWS Amplify -> `meritly` (`d2rv31ji34ohbs`)** and authorize the AWS Amplify GitHub App for `https://github.com/MuthuKumar257/MERITLY`. [amplify.yml](./amplify.yml) installs workspace dependencies from the repo root (`cd .. && npm ci && cd frontend`) and sets:
- `VITE_APP_NAME`: `Meritly`
- `VITE_API_URL`: `https://mhyel342bnfsum4yqzzbrs3fnq0yduih.lambda-url.ap-south-1.on.aws`
- `VITE_AWS_REGION`: `ap-south-1`

---

## 15. Frontend and Backend Integration

1. Deploy Lambda initially with a placeholder origin, or update CORS immediately after Amplify assigns your domain:
   - Re-run `deploy-lambda.mjs` with `FRONTEND_URL=https://main.<app-id>.amplifyapp.com` so both Lambda `FRONTEND_URL`/`ALLOWED_ORIGINS` and Lambda Function URL CORS match your Amplify domain.
2. Any time `VITE_API_URL` changes in Amplify environment variables, trigger a **redeploy/rebuild** in Amplify because Vite injects `VITE_*` variables at build time.

---

## 16. Production Verification Checklist

- [ ] Frontend loads over HTTPS on the Amplify domain.
- [ ] Direct browser refresh on `/login`, `/register`, and `/impact` returns HTTP 200 (SPA rewrite active).
- [ ] `GET <FUNCTION_URL>/health` returns `{"success":true,"data":{"status":"ok","service":"meritly-api",...}}`.
- [ ] Administrator logs in with `create-admin.mjs` credentials.
- [ ] Initial dashboards and `/impact` show `0` pledges, `0` shelters, and clean empty states.
- [ ] New donor registration creates persistent records in `meritly-prod-users` and `meritly-prod-email-index`.
- [ ] Non-admin user calling `/api/v1/admin/users` receives `403 Forbidden`.
- [ ] Volunteer task views redact donor street address and phone until claimed (`AVAILABLE` -> `CLAIMED`), and redact again after `COMPLETED`.

---

## 17. Troubleshooting

| Symptom | Likely Cause & Fix |
|---|---|
| Lambda `500` on startup | Missing `JWT_SECRET`, `JWT_REFRESH_SECRET`, `OTP_SECRET`, `TABLE_PREFIX`, or `STORAGE_MODE=aws` in `NODE_ENV=production`. Check CloudWatch Logs for `/aws/lambda/meritly-prod-api`. |
| Lambda `403` from Function URL | Missing `lambda:InvokeFunctionUrl` or `lambda:InvokeFunction` (`--invoked-via-function-url`) resource permission (`scripts/deploy-lambda.mjs` adds both), or endpoint-level role rejection inside app RBAC (expected for `PENDING`/non-admin users). |
| CORS errors in browser | Amplify URL missing from `url-cors.json` `AllowOrigins` or trailing slash mismatch (`https://...` without trailing `/`). |
| `AccessDeniedException` on DynamoDB | IAM policy resource ARN prefix does not match `TABLE_PREFIX` (`arn:aws:dynamodb:<region>:<acct>:table/meritly-prod-*`). |
| `ResourceNotFoundException` on DynamoDB | Tables not created in the target region or `TABLE_PREFIX` mismatch between `create-tables.mjs` and Lambda env vars. |
| `401 INVALID_TOKEN` after login | Session revoked/expired, or clock/secret mismatch after changing `JWT_SECRET`. |
| ZIP / Handler error | Ensure `esbuild` outputs `dist/index.mjs` and Lambda handler is set to `index.handler`. |
| Amplify build failure | Ensure `package-lock.json` is committed cleanly at repo root and `appRoot: frontend` is configured. |
| React Router 404 on page refresh | Missing `200 (Rewrite)` rule to `/index.html` in Amplify Hosting Rewrites and redirects. |
| `409 Conflict` on registration / claim | Expected concurrency behavior: duplicate email (`EMAIL_EXISTS`) or simultaneous volunteer claim (`TASK_ALREADY_CLAIMED`). |

---

## 18. Updating Production

- **Frontend updates:** Push commits to `main`; Amplify automatically rebuilds (`npm ci && npm run build`).
- **Backend updates:** Run `npm test && node scripts/deploy-lambda.mjs` with your production environment variables. This updates Lambda code without touching DynamoDB data.
- **Environment variable updates:** Update via Lambda Configuration (restarts warm containers safely) or Amplify Console (requires frontend rebuild for `VITE_*`).
- **Schema evolution:** Add new optional attributes or non-breaking GSIs via `UpdateTable`; never delete/recreate persistent production tables.
- **Rollback:** Use Lambda qualified versions/aliases or `aws amplify start-job` on the previous commit.

---

## 19. Cost Management

- AWS Amplify Hosting, AWS Lambda, and DynamoDB on-demand (`PAY_PER_REQUEST`) bill based on actual requests, storage, GB-seconds, and build minutes.
- Free-tier eligibility and ongoing charges depend on your specific AWS account age and traffic volume—do not assume zero charges.
- Configure **AWS Budgets** with email alerts (e.g., \$5 / \$10 monthly thresholds) before opening traffic.

---

## 20. Security Checklist

- [ ] No `.env`, `.pem`, `.key`, `.zip`, or secrets committed to Git.
- [ ] No default passwords or demo accounts in runtime code or UI.
- [ ] IAM policy scoped strictly to `meritly-prod-*` DynamoDB tables/indexes.
- [ ] CORS restricted strictly to the Amplify HTTPS domain.
- [ ] `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `OTP_SECRET` >= 32 random chars.
- [ ] Initial admin created exclusively via `scripts/create-admin.mjs`.
- [ ] `STORAGE_MODE=aws` enforced in `NODE_ENV=production`.
- [ ] DynamoDB Deletion Protection and PITR enabled on `meritly-prod-*`.
- [ ] Donor street addresses and phones redacted before volunteer claim and after completion.

---

## 21. Known Limitations

Due to the strict 3-service AWS boundary (Amplify Hosting, Lambda Function URL, DynamoDB):
- **No native email/SMS service:** Email verification, automated forgot-password emails, and SNS alerts are not used; account recovery is administrator-assisted via `POST /api/v1/admin/users/:id/reset-password`.
- **No dedicated object storage (S3):** Item categories use icons and text-based verification without photo uploads.
- **No EventBridge background cron:** Reservation expiration cleanup runs via admin-triggered `POST /api/v1/admin/cleanup-reservations`.
- **No WebSockets:** In-app notifications and dashboards use adaptive TanStack Query polling (`4s` tasks, `6s` operations/notifications, `20s` analytics, paused in background tabs).
- **Address-only UI / straight-line fallback:** The interactive UI collects structured street addresses without map/GPS dependencies; when coordinates are absent, priority proximity uses a neutral `50/100` score without fabricating coordinates or road travel times.
- **Per-container rate limiting:** `InMemoryRateLimiter` protects individual Lambda execution environments rather than sharing counters globally across concurrent containers.

---

## 22. Synchronization & Caching Architecture

- **Authoritative Source:** All production records persist in Amazon DynamoDB (`meritly-prod-*`). Primary-key `GetItem` reads in `AwsMultiTableStore` use `ConsistentRead: true` for strong read-after-write accuracy across auth checks, task claims, inventory, and idempotency records.
- **Atomic Cross-Entity Transactions:** `TransactWriteItems` updates donations, shelter requirements, allocations, delivery tasks, inventory balances, append-only inventory transactions, and audit logs atomically (`HTTP 409 Conflict` on version mismatch or concurrent claim).
- **Frontend Cache & Session Isolation:**
  - `QueryClient` enables `refetchOnWindowFocus: true`, `refetchOnReconnect: true`, and `staleTime: 2_000`.
  - Adaptive polling (`refetchIntervalInBackground: false`): `4s` for active delivery tasks, `6s` for donations/requirements/allocations/inventory/admin queues/notifications, `20s` for dashboard & analytics summaries.
  - `AuthProvider` calls `queryClient.clear()` on login, registration, logout, cross-tab `storage` logout, and `401 SESSION_REVOKED` / `403 ACCOUNT_SUSPENDED` events, and polls `/auth/me` every `8s` for `PENDING` managers until approved.
  - Every mutation invokes `invalidateAllOperationalQueries(qc)` to refresh all linked views immediately.

---

## 23. Final Deployment Checklist

- [ ] `npm ci && npm run lint && npm run typecheck && npm test && npm run build` all pass locally.
- [ ] `node scripts/create-tables.mjs --profile meritly --region ap-south-1 --prefix meritly-prod-` succeeded across all 16 tables.
- [ ] `node scripts/create-admin.mjs --profile meritly --region ap-south-1 --prefix meritly-prod-` initialized the production administrator.
- [ ] `node scripts/deploy-lambda.mjs` succeeded and `/health` returned HTTP 200.
- [ ] Amplify Hosting (`d2rv31ji34ohbs`) deployed `main` with `VITE_API_URL` and SPA `200 (Rewrite)` rule.
- [ ] Lambda CORS updated to `https://main.d2rv31ji34ohbs.amplifyapp.com`.
- [ ] `node scripts/verify-deployment.mjs` confirmed all checks pass.
