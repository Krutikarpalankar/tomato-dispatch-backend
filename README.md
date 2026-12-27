# Tomato Dispatch Backend (Java 17 + Spring Boot 3.3 + MySQL + Redis)

Drop-in Spring Boot implementation completing all 6 remaining AccioJob AI Open Round 2 tasks plus production MySQL migration from H2.

## Run with Docker Compose (MySQL 8 + Redis 7 + Spring Boot)

```bash
export JWT_SECRET=$(openssl rand -hex 32)
export WEBHOOK_SECRET=whsec_aiopen_r2_test
export GEMINI_API_KEY=your_key_here
docker compose up --build
```

- API base URL: `http://localhost:8080`
- OpenAPI / Swagger UI: `http://localhost:8080/docs`
- OpenAPI JSON: `http://localhost:8080/openapi.json`

## Run Tests Locally (H2 MySQL-compat profile)

```bash
mvn test
```

## Migrating from H2 to MySQL

1. `application.yml` defaults to `com.mysql.cj.jdbc.Driver` with HikariCP (`maximum-pool-size: 30`) and `spring.jpa.hibernate.ddl-auto: validate`.
2. Flyway runs `src/main/resources/db/migration/V1__init_schema.sql` automatically, creating `riders` (with `CHECK (active_orders <= capacity)`), `orders` (`idempotency_key UNIQUE`), `dispatch_offers`, `processed_webhooks`, and `delay_classifications`.
3. Use `application-local.yml` (`-Dspring.profiles.active=local`) only for fast in-memory tests.

## How All 6 Tasks Are Implemented

1. **Offer expiry & retry**: `DispatchService.sweepExpiredOffers()` runs every 1s, expires pending offers past `expires_at` (30s), and re-queues via Redis; late accepts return HTTP `409 OFFER_EXPIRED`.
2. **Redis GEO & rider locations**: `RiderGeoService` writes `GEOADD riders:geo` + `ZADD riders:last_seen`, queries nearest riders via `GEOSEARCH`, and evicts riders silent >60s.
3. **Reliable async dispatch queue**: `DispatchQueueService` uses a Redis Sorted Set delayed queue (`dispatch:delayed`) with atomic pop, exponential backoff, and dead-letter queue (`dispatch:dlq`).
4. **ETA & live SSE tracking**: `EtaService` calculates road-factor adjusted ETAs; `RealtimeTrackingService` streams `snapshot`, `status`, `location`, and `offer` over `GET /api/orders/{id}/track`.
5. **Grounded AI support**: `AiSupportService` calls Gemini Interactions API (`gemini-helium`) with tool calls (`get_order_status`, `get_rider_telemetry`, `classify_and_record_delay`).
6. **Concurrency tests & Docker**: `DispatchConcurrencyIntegrationTest`, `Dockerfile`, and `docker-compose.yml`.
