# Tomato Dispatch Backend

High-concurrency food delivery dispatch backend built with Express, TypeScript, real-time SSE tracking, asynchronous worker queue, geospatial rider index, HMAC-SHA256 payment webhook verification, and grounded Gemini AI customer support.

## Implemented Requirements

- **M1 Auth & RBAC**: HS256 JWT tokens for `customer`, `restaurant`, `rider`, and `admin` roles with Zod request validation and consistent `{ error: { code, message, details, request_id } }` responses.
- **M2 Order State Machine & Idempotency**: Strict transitions (`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`, plus cancellation rules) and mandatory `Idempotency-Key` header on `POST /api/orders`.
- **M3 Geospatial Rider Index**: O(1) spatial grid-bucket index mirroring Redis `GEOADD`/`GEOSEARCH` with Haversine distance sorting and automatic 60-second offline detection.
- **M4 Async Dispatch Queue & Concurrency Safety**: Order dispatch never runs inside the HTTP request. When an order becomes `READY`, it is enqueued to the async worker with expanding radii (3km → 6km → 10km → 15km), 30-second offer expiry timers, automatic retry to the next nearest rider, dead-letter queue (DLQ), and atomic dual-lock assignment guaranteeing **zero double assignment** and **strict rider capacity limits**.
- **M5 Live Tracking & Dynamic ETA**: Server-Sent Events (`GET /api/orders/:id/track`) broadcasting `snapshot`, `status`, `location`, `eta`, and `offer` events with road-factor & surge-adjusted ETA updates.
- **M6 Signed Payment Webhooks**: `POST /api/payments/webhook` verifies `X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` using `crypto.timingSafeEqual`, enforces ±300s timestamp replay protection, deduplicates `event.id` idempotently, and blocks `PLACED → ACCEPTED` until payment succeeds.
- **M7 Grounded AI Support**: `POST /api/support/ask` powered by `@google/genai` (`gemini-helium`) with tool calls (`get_order_status`, `get_dispatch_history`, `get_rider_telemetry`, `classify_and_record_delay`) so answers never invent statuses and delay reasons are classified for operations analytics.
- **Bonus Features**: Route batching (2 compatible orders per rider scored by detour km), surge-aware pricing & queue priority, and sliding-window rate limiting with `X-RateLimit-*` headers.
- **OpenAPI Docs**: Served live at `/docs` and `/openapi.json`.

## Environment Variables

Configure via `.env` or deployment Secrets:

- `GEMINI_API_KEY` — Gemini API key for `POST /api/support/ask`
- `JWT_SECRET` — Signing secret for HS256 JWT tokens
- `WEBHOOK_SECRET` — HMAC-SHA256 signing secret (set to `whsec_aiopen_r2_test` for Round 2 automated evaluation)
- `ENABLE_EVAL_HOOKS` — `true` to expose `POST /api/eval/actors`
- `OFFER_TTL_MS` — Offer expiry window (default `30000`)
- `RIDER_OFFLINE_AFTER_MS` — Silence threshold for offline marking (default `60000`)
- `DATABASE_URL` / `REDIS_URL` — Optional production connection strings when migrating from single-instance store to clustered MySQL + Redis.

## Walkthrough Q&A

1. **How do you prevent double assignment?**
   Offer acceptance acquires deterministic per-order and per-rider mutex locks (`order:{id}` then `rider:{id}` to prevent deadlocks), atomically checks `offer.status === 'PENDING'`, `order.assigned_rider_id === null`, and `rider.active_order_ids.length < rider.capacity`, commits the assignment, and marks sibling offers `SUPERSEDED`. In a horizontally scaled MySQL/Redis deployment, the exact same lock maps to `SELECT ... FOR UPDATE` inside a DB transaction plus a Redis `SET NX PX` lease.
2. **What happens when a rider accepts after the 30-second timeout?**
   Both the background sweeper (every 500ms) and `acceptOffer` itself compare `Date.now() > offer.expires_at_ms`. Late acceptance is deterministically rejected with HTTP `409` (`OFFER_EXPIRED`), and the async worker automatically re-queues the order to offer to the next nearest eligible rider.
3. **How do rider location writes scale?**
   Pings (`POST /api/riders/:id/location`) update a spatial grid-bucketed `GeoIndex` in O(1) time (bucket moves only when crossing a ~1.1km cell boundary) and broadcast SSE events only to subscribers actively tracking that rider's assigned orders. With 100 riders pinging every 5 seconds (20 writes/sec) or 10,000 riders (2,000 writes/sec), this pattern maps cleanly to Redis `GEOADD` + sorted-set heartbeat expiry (`ZADD riders:seen <ts> <rider_id>`).

## Commands

```bash
npm run dev        # Start Express API + async queue + dashboard on port 3000
npm run test       # Run G1 integration & concurrency race test suite
npm run simulate   # Run G2 load simulator (100 moving riders, 200 orders)
npm run build      # Build production frontend bundle
```
