# Meritly — REST API Reference

Base Path: `/api/v1` (plus `GET /health`)  
Response Envelope:
- Success: `{ "success": true, "data": <T>, "requestId": "<uuid>" }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": ... }, "requestId": "<uuid>" }`

## System & Public
- `GET /health` — Health & storage mode check
- `GET /api/v1/public/impact` — Privacy-safe aggregate impact counts & category distribution

## Authentication (`bcryptjs` + Rotating Refresh Tokens)
- `POST /api/v1/auth/register` — Public registration (`DONOR`, `VOLUNTEER`, `COLLECTION_MANAGER`, `SHELTER_MANAGER`)
- `POST /api/v1/auth/login` — Email & password login -> `{ accessToken, refreshToken, user }`
- `POST /api/v1/auth/refresh` — Rotate refresh token -> new `{ accessToken, refreshToken, user }`
- `POST /api/v1/auth/logout` — Revoke active session
- `POST /api/v1/auth/change-password` — Update password and revoke all prior sessions
- `GET /api/v1/auth/me`, `PATCH /api/v1/auth/me` — Read/update current profile & volunteer configuration

## Addresses (Doorstep Pickup)
- `GET /api/v1/addresses` — List donor's saved addresses
- `POST /api/v1/addresses` — Create saved address (optional `lat`/`lng`; never invented for manual addresses)
- `PATCH /api/v1/addresses/:id` — Update owned address
- `DELETE /api/v1/addresses/:id` — Delete owned address

## Donations
- `GET /api/v1/donations` — Role-scoped paginated donations list
- `POST /api/v1/donations` — Register donation (`DIRECT_SHELTER_DELIVERY`, `COLLECTION_CENTRE_DROP_OFF`, `DOORSTEP_COLLECTION_TO_CENTRE`)
- `GET /api/v1/donations/:id` — View donation (+ active pickup OTPs for owning donor)
- `PATCH /api/v1/donations/:id` — Update unallocated donation
- `POST /api/v1/donations/:id/cancel` — Cancel uncollected donation
- `POST /api/v1/donations/:id/verify` — Collection centre `ACCEPT`, `RECEIVE`, `VERIFY`, `REJECT` (idempotent)

## Collection Centres, Shelters, Requirements & Inventory
- `GET /api/v1/collection-centres`, `POST /api/v1/collection-centres`, `PATCH /api/v1/collection-centres/:id`
- `GET /api/v1/shelters`, `POST /api/v1/shelters`, `PATCH /api/v1/shelters/:id`
- `GET /api/v1/requirements`, `POST /api/v1/requirements`, `PATCH /api/v1/requirements/:id`, `POST /api/v1/requirements/:id/cancel`
- `GET /api/v1/inventory`, `GET /api/v1/inventory/transactions`, `POST /api/v1/inventory/adjust`

## Allocations & Delivery Tasks
- `POST /api/v1/allocations/recommend` — Deterministic 4-weight recommendations
- `POST /api/v1/allocations/confirm` — Transactional reservation + delivery task creation
- `GET /api/v1/allocations` — List committed allocations
- `GET /api/v1/delivery-tasks` — List role-filtered delivery tasks
- `GET /api/v1/delivery-tasks/nearby` — Volunteer proximity & capacity filtered pool (redacted donor info)
- `GET /api/v1/delivery-tasks/:id` — View task (reveals full address only to active assigned volunteer; reveals delivery OTP to authorized shelter/centre)
- `POST /api/v1/delivery-tasks/:id/claim` — Atomic claim (`409` on conflict)
- `POST /api/v1/delivery-tasks/:id/schedule-pickup` — Set pickup slot
- `POST /api/v1/delivery-tasks/:id/cancel` — Release claimed task back to `AVAILABLE`
- `POST /api/v1/delivery-tasks/:id/verify-pickup` — Enter 6-digit donor/centre OTP + collected quantity
- `POST /api/v1/delivery-tasks/:id/start` — Transition `PICKUP_VERIFIED` -> `IN_TRANSIT`
- `POST /api/v1/delivery-tasks/:id/confirm-delivery` — Shelter/centre confirms receipt OTP + quantity
- `POST /api/v1/delivery-tasks/:id/resolve-dispute` — Admin resolves `DISPUTED` task

## Notifications, Analytics & Administration
- `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`
- `GET /api/v1/analytics/summary`
- `GET /api/v1/admin/users`, `PATCH /api/v1/admin/users/:id/status`
- `GET /api/v1/admin/audit-logs`, `POST /api/v1/admin/cleanup-reservations`
- `GET /api/v1/admin/settings`, `PATCH /api/v1/admin/settings`
