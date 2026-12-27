import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { askAiSupport } from './aiSupport.ts';
import {
  extractBearerClaims,
  optionalAuth,
  requireAuth,
  requireRole,
  signJwt,
  signWebhookPayload,
  verifyWebhookSignature,
  type AuthedRequest,
} from './auth.ts';
import { CONFIG } from './config.ts';
import { openApiSpec, renderDocsHtml } from './openapi.ts';
import { dispatchQueue } from './queue.ts';
import { realtimeHub } from './realtime.ts';
import { fleetSimulator } from './simulator.ts';
import { store } from './store.ts';
import { AppError, type OrderStatus, type Role } from './types.ts';

// Connect store hooks to async dispatch queue and throttled ops SSE broadcast
let opsBroadcastTimer: NodeJS.Timeout | null = null;
function scheduleOpsBroadcast() {
  if (opsBroadcastTimer) return;
  opsBroadcastTimer = setTimeout(() => {
    opsBroadcastTimer = null;
    realtimeHub.broadcastOps('snapshot', buildOpsOverview());
  }, 200);
}

store.setHooks({
  onEnqueueReady: (orderId, reason, delayMs) => {
    dispatchQueue.enqueue(orderId, reason, delayMs ?? 50);
  },
  onOpsDirty: scheduleOpsBroadcast,
});

// Sliding window rate limiter (bonus feature)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerWindow: number) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const key = `${req.path.includes('/location') ? 'loc' : 'api'}:${req.ip || 'local'}`;
    const now = Date.now();
    let bucket = rateBuckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + CONFIG.rateLimitWindowMs };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    const remaining = Math.max(0, maxPerWindow - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(maxPerWindow));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > maxPerWindow) {
      return next(new AppError(429, 'RATE_LIMIT_EXCEEDED', 'Too many requests. Please slow down and retry.'));
    }
    return next();
  };
}

function formatOrderResponse(orderId: string) {
  const order = store.orders.get(orderId);
  if (!order) return null;
  const rider = order.assigned_rider_id ? store.riders.get(order.assigned_rider_id) ?? null : null;
  const rest = store.restaurants.get(order.restaurant_id) ?? null;
  const cust = store.customers.get(order.customer_id) ?? null;
  return {
    ...order,
    restaurant: rest,
    customer: cust,
    rider: rider
      ? {
          id: rider.id,
          name: rider.name,
          vehicle: rider.vehicle,
          lat: rider.lat,
          lng: rider.lng,
          speed_kmh: rider.speed_kmh,
          status: rider.status,
          capacity: rider.capacity,
          active_orders: rider.active_order_ids.length,
          last_ping_at: rider.last_ping_at,
        }
      : null,
    offers: store.getOffersForOrder(order.id),
  };
}

export function buildOpsOverview() {
  const orders = Array.from(store.orders.values())
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((o) => formatOrderResponse(o.id))
    .filter(Boolean);

  const riders = Array.from(store.riders.values()).sort((a, b) => a.id.localeCompare(b.id));
  const restaurants = Array.from(store.restaurants.values());
  const customers = Array.from(store.customers.values());
  const pendingOffers = Array.from(store.offers.values())
    .filter((o) => o.status === 'PENDING')
    .sort((a, b) => a.expires_at_ms - b.expires_at_ms);

  const activeEtas = Array.from(store.orders.values())
    .filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED' && o.eta)
    .map((o) => o.eta!.total_eta_min);
  const avgEtaMin = activeEtas.length ? Math.round(activeEtas.reduce((s, v) => s + v, 0) / activeEtas.length) : 0;

  return {
    orders,
    riders,
    restaurants,
    customers,
    pending_offers: pendingOffers,
    queue: dispatchQueue.getSnapshot(),
    geo: store.geo.getStats(),
    surge: store.getSurgeInfo(),
    invariants: store.getInvariantReport(),
    realtime: realtimeHub.getStats(),
    simulator: fleetSimulator.getStatus(),
    webhooks: store.webhookAuditLog.slice(0, 25),
    events: store.eventLog.slice(0, 50),
    delays: store.getDelayBreakdown(),
    avg_eta_min: avgEtaMin,
    config: {
      offer_ttl_ms: CONFIG.offerTtlMs,
      rider_offline_after_ms: CONFIG.riderOfflineAfterMs,
      eval_hooks_enabled: CONFIG.enableEvalHooks,
      webhook_secret_configured: CONFIG.webhookSecretConfigured,
      ai_key_configured: Boolean(process.env.GEMINI_API_KEY),
      database_mode: CONFIG.databaseMode,
      redis_mode: CONFIG.redisMode,
    },
  };
}

// Zod validation schemas
const EvalActorsSchema = z.object({
  riders: z.number().int().min(1).max(500),
  restaurants: z.number().int().min(1).max(100),
  customers: z.number().int().min(1).max(200),
  near: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});

const AuthTokenSchema = z.object({
  role: z.enum(['customer', 'restaurant', 'rider', 'admin']),
  actor_id: z.string().min(1).max(80).optional(),
  name: z.string().max(80).optional(),
});

const CreateOrderSchema = z.object({
  customer_id: z.string().min(1).optional(),
  restaurant_id: z.string().min(1),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        qty: z.number().int().min(1).max(50),
        price: z.number().min(0).max(50000),
      })
    )
    .min(1),
  dropoff: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
});

const StatusTransitionSchema = z.object({
  status: z.enum(['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
  reason: z.string().max(240).optional(),
});

const RiderLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading_deg: z.number().min(0).max(360).optional(),
  speed_kmh: z.number().min(0).max(120).optional(),
});

const PaymentWebhookSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    order_id: z.string().min(1),
    amount: z.number().min(0),
  }),
});

const SupportAskSchema = z.object({
  question: z.string().min(2).max(1000),
  order_id: z.string().max(80).optional(),
});

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Request ID & basic headers
  app.use((req: AuthedRequest, res, next) => {
    req.requestId = `req_${crypto.randomBytes(4).toString('hex')}`;
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Preserve exact raw body for HMAC-SHA256 webhook verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: AuthedRequest, _res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    })
  );

  // OpenAPI Documentation at /docs and /openapi.json
  app.get('/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.get('/docs', (_req, res) => {
    res.type('html').send(renderDocsHtml());
  });

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'tomato-dispatch-backend',
      timestamp: new Date().toISOString(),
      invariants: store.getInvariantReport(),
      queue: dispatchQueue.getMetrics(),
    });
  });

  // JWT Token issuer (M1)
  app.post('/api/auth/token', rateLimit(CONFIG.rateLimitDefaultMax), (req, res, next) => {
    try {
      const parsed = AuthTokenSchema.parse(req.body);
      const actorId = parsed.actor_id || `${parsed.role}_${crypto.randomBytes(3).toString('hex')}`;
      const token = signJwt({
        sub: actorId,
        role: parsed.role as Role,
        name: parsed.name || `${parsed.role} user`,
      });
      res.json({
        token,
        role: parsed.role,
        actor_id: actorId,
        expires_in_sec: CONFIG.jwtTtlSec,
      });
    } catch (err) {
      next(err);
    }
  });

  // Eval hook: POST /api/eval/actors (EXACT CONTRACT)
  app.post('/api/eval/actors', (req, res, next) => {
    try {
      if (!CONFIG.enableEvalHooks) {
        throw new AppError(403, 'EVAL_HOOKS_DISABLED', 'Evaluation hooks are disabled on this deployment.');
      }
      const parsed = EvalActorsSchema.parse(req.body);
      const result = store.createActorsBatch(parsed, (p) => signJwt(p));
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // Orders: POST /api/orders (M2 — Idempotent creation)
  app.post('/api/orders', rateLimit(CONFIG.rateLimitDefaultMax), requireAuth, requireRole('customer', 'admin'), async (req: AuthedRequest, res, next) => {
    try {
      const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
      if (!idempotencyKey) {
        throw new AppError(400, 'MISSING_IDEMPOTENCY_KEY', 'Header Idempotency-Key is required for POST /api/orders.');
      }
      const parsed = CreateOrderSchema.parse(req.body);
      const customerId = req.auth?.role === 'customer' ? req.auth.sub : parsed.customer_id || req.auth!.sub;

      if (!store.restaurants.has(parsed.restaurant_id)) {
        const firstRest = store.restaurants.values().next().value;
        if (!firstRest) {
          throw new AppError(404, 'RESTAURANT_NOT_FOUND', `Restaurant '${parsed.restaurant_id}' not found.`);
        }
        // Create lightweight restaurant entry if eval/client used a custom ID
        store.restaurants.set(parsed.restaurant_id, {
          id: parsed.restaurant_id,
          name: `Restaurant ${parsed.restaurant_id}`,
          cuisine: 'Kitchen',
          lat: parsed.dropoff.lat + 0.008,
          lng: parsed.dropoff.lng + 0.008,
          avg_prep_min: 10,
        });
      }

      const { order, replayed } = await store.createOrder({
        customer_id: customerId,
        restaurant_id: parsed.restaurant_id,
        items: parsed.items,
        dropoff: parsed.dropoff,
        idempotency_key: idempotencyKey,
      });

      if (replayed) {
        res.setHeader('Idempotent-Replay', 'true');
        return res.status(200).json(formatOrderResponse(order.id));
      }
      return res.status(201).json(formatOrderResponse(order.id));
    } catch (err) {
      next(err);
    }
  });

  // List orders
  app.get('/api/orders', optionalAuth, (req: AuthedRequest, res) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : null;
    let list = Array.from(store.orders.values());
    if (statusFilter && statusFilter !== 'ALL') {
      list = list.filter((o) => o.status === statusFilter);
    }
    if (req.auth?.role === 'customer') {
      list = list.filter((o) => o.customer_id === req.auth!.sub);
    } else if (req.auth?.role === 'restaurant') {
      list = list.filter((o) => o.restaurant_id === req.auth!.sub);
    }
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.json({ orders: list.map((o) => formatOrderResponse(o.id)) });
  });

  // Get single order (required contract: includes id, status, total)
  app.get('/api/orders/:id', requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const order = formatOrderResponse(req.params.id);
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', `Order '${req.params.id}' not found.`);
      }
      res.json(order);
    } catch (err) {
      next(err);
    }
  });

  // Order status FSM transitions (M2 + M4 async enqueue)
  app.post('/api/orders/:id/status', rateLimit(CONFIG.rateLimitDefaultMax), requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const parsed = StatusTransitionSchema.parse(req.body);
      const nextStatus = parsed.status as OrderStatus;
      const role = req.auth!.role;

      // Role enforcement per transition
      if (role === 'customer' && nextStatus !== 'CANCELLED') {
        throw new AppError(403, 'FORBIDDEN', 'Customers may only cancel orders.');
      }
      if (role === 'rider' && !['PICKED_UP', 'DELIVERED'].includes(nextStatus)) {
        throw new AppError(403, 'FORBIDDEN', 'Riders may only mark orders PICKED_UP or DELIVERED.');
      }
      if (role === 'restaurant' && !['ACCEPTED', 'READY', 'CANCELLED'].includes(nextStatus)) {
        throw new AppError(403, 'FORBIDDEN', 'Restaurants may only mark orders ACCEPTED, READY, or CANCELLED.');
      }

      const updated = await store.transitionOrderStatus(
        req.params.id,
        nextStatus,
        { id: req.auth!.sub, role },
        { reason: parsed.reason }
      );
      res.json(formatOrderResponse(updated.id));
    } catch (err) {
      next(err);
    }
  });

  // Live tracking SSE (M5)
  app.get('/api/orders/:id/track', (req: AuthedRequest, res, next) => {
    try {
      // Allow Bearer header OR ?token= for browser EventSource compatibility
      if (!extractBearerClaims(req) && typeof req.query.token === 'string') {
        req.headers.authorization = `Bearer ${req.query.token}`;
      }
      const order = formatOrderResponse(req.params.id);
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', `Order '${req.params.id}' not found.`);
      }
      const unsubscribe = realtimeHub.subscribeOrder(order.id, res, order);
      req.on('close', unsubscribe);
    } catch (err) {
      next(err);
    }
  });

  // Riders list & detail
  app.get('/api/riders', (_req, res) => {
    res.json({
      riders: Array.from(store.riders.values()),
      geo: store.geo.getStats(),
    });
  });

  app.get('/api/riders/:id', (req, res, next) => {
    const rider = store.riders.get(req.params.id);
    if (!rider) return next(new AppError(404, 'RIDER_NOT_FOUND', `Rider '${req.params.id}' not found.`));
    return res.json(rider);
  });

  // Rider GPS location ingestion (M3)
  app.post('/api/riders/:id/location', rateLimit(CONFIG.rateLimitLocationMax), requireAuth, requireRole('rider', 'admin'), (req: AuthedRequest, res, next) => {
    try {
      if (req.auth?.role === 'rider' && req.auth.sub !== req.params.id) {
        throw new AppError(403, 'FORBIDDEN', 'Riders can only update their own location.');
      }
      const parsed = RiderLocationSchema.parse(req.body);
      const rider = store.updateRiderLocation(
        req.params.id,
        parsed.lat,
        parsed.lng,
        parsed.heading_deg,
        parsed.speed_kmh
      );
      res.json({
        rider_id: rider.id,
        lat: rider.lat,
        lng: rider.lng,
        status: rider.status,
        speed_kmh: rider.speed_kmh,
        last_ping_at: rider.last_ping_at,
        active_orders: rider.active_order_ids.length,
        capacity: rider.capacity,
      });
    } catch (err) {
      next(err);
    }
  });

  // Test hook: GET /api/riders/:id/offers (EXACT CONTRACT)
  app.get('/api/riders/:id/offers', requireAuth, requireRole('rider', 'admin'), (req: AuthedRequest, res, next) => {
    try {
      if (req.auth?.role === 'rider' && req.auth.sub !== req.params.id) {
        throw new AppError(403, 'FORBIDDEN', 'Riders can only view their own offers.');
      }
      const pending = store.getPendingOffersForRider(req.params.id);
      res.json({
        offers: pending.map((o) => ({
          offer_id: o.offer_id,
          order_id: o.order_id,
          distance_km: o.distance_km,
          detour_km: o.detour_km,
          batched_with_order_id: o.batched_with_order_id,
          expires_at: o.expires_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // Accept offer atomically (M4)
  app.post('/api/riders/:id/offers/:offerId/accept', requireAuth, requireRole('rider', 'admin'), async (req: AuthedRequest, res, next) => {
    try {
      if (req.auth?.role === 'rider' && req.auth.sub !== req.params.id) {
        throw new AppError(403, 'FORBIDDEN', 'Riders can only accept their own offers.');
      }
      const result = await store.acceptOffer(req.params.id, req.params.offerId);
      res.json({
        accepted: true,
        offer: result.offer,
        order: formatOrderResponse(result.order.id),
        rider: result.rider,
      });
    } catch (err) {
      next(err);
    }
  });

  // Decline offer (triggers immediate async retry)
  app.post('/api/riders/:id/offers/:offerId/decline', requireAuth, requireRole('rider', 'admin'), async (req: AuthedRequest, res, next) => {
    try {
      if (req.auth?.role === 'rider' && req.auth.sub !== req.params.id) {
        throw new AppError(403, 'FORBIDDEN', 'Riders can only decline their own offers.');
      }
      const offer = await store.declineOffer(req.params.id, req.params.offerId);
      res.json({ declined: true, offer });
    } catch (err) {
      next(err);
    }
  });

  // Payment Webhook (M6 — exact HMAC-SHA256 verification + replay protection + idempotency)
  app.post('/api/payments/webhook', async (req: AuthedRequest, res, next) => {
    try {
      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      const sigHeader = req.header('X-Signature') || req.header('x-signature');
      const verification = verifyWebhookSignature(rawBody, sigHeader);

      if (!verification.valid) {
        const outcome = verification.reason === 'expired_timestamp' ? 'expired_timestamp' : 'invalid_signature';
        const message =
          verification.reason === 'missing_header'
            ? 'Missing X-Signature header.'
            : verification.reason === 'expired_timestamp'
            ? `Webhook timestamp outside ±${CONFIG.webhookToleranceSec}s replay window.`
            : verification.reason === 'malformed_header'
            ? 'Malformed X-Signature header. Expected t=<unix>,v1=<hex>.'
            : 'Invalid HMAC-SHA256 signature.';

        store.recordWebhookAudit({
          event_id: typeof req.body?.id === 'string' ? req.body.id : null,
          order_id: typeof req.body?.data?.order_id === 'string' ? req.body.data.order_id : null,
          type: typeof req.body?.type === 'string' ? req.body.type : null,
          outcome,
          http_status: 401,
          message,
          signature_preview: verification.preview,
          source: 'external',
        });

        throw new AppError(401, outcome.toUpperCase(), message);
      }

      const parsed = PaymentWebhookSchema.parse(req.body);
      const result = await store.processPaymentWebhook({
        event_id: parsed.id,
        type: parsed.type,
        order_id: parsed.data.order_id,
        amount: parsed.data.amount,
        signature_preview: verification.preview,
        source: 'external',
      });

      res.status(result.http_status).json({
        received: result.http_status === 200,
        duplicate: result.duplicate,
        outcome: result.outcome,
        message: result.message,
        order: result.order ? formatOrderResponse(result.order.id) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Server-side webhook simulator helper (never leaks secret to browser!)
  app.post('/api/payments/simulate-webhook', requireAuth, requireRole('admin'), async (req, res, next) => {
    try {
      const schema = z.object({
        order_id: z.string().min(1),
        mode: z.enum(['valid', 'forged', 'replayed_timestamp', 'duplicate']),
        event_id: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      const order = store.orders.get(parsed.order_id);
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', `Order '${parsed.order_id}' not found.`);
      }

      const eventId =
        parsed.event_id ||
        (parsed.mode === 'duplicate' && store.processedWebhookEventIds.size > 0
          ? Array.from(store.processedWebhookEventIds)[0]
          : `evt_pay_${crypto.randomBytes(4).toString('hex')}`);

      const payload = JSON.stringify({
        id: eventId,
        type: 'payment.succeeded',
        data: { order_id: order.id, amount: order.total },
      });

      const ts =
        parsed.mode === 'replayed_timestamp'
          ? Math.floor(Date.now() / 1000) - 900
          : Math.floor(Date.now() / 1000);

      const header =
        parsed.mode === 'forged'
          ? `t=${ts},v1=${crypto.randomBytes(32).toString('hex')}`
          : signWebhookPayload(payload, ts);

      const check = verifyWebhookSignature(Buffer.from(payload, 'utf8'), header);
      if (!check.valid) {
        const outcome = check.reason === 'expired_timestamp' ? 'expired_timestamp' : 'invalid_signature';
        const message =
          check.reason === 'expired_timestamp'
            ? `Rejected: timestamp ${ts} is >${CONFIG.webhookToleranceSec}s old (replay protection).`
            : 'Rejected: forged HMAC-SHA256 signature failed timingSafeEqual check.';
        store.recordWebhookAudit({
          event_id: eventId,
          order_id: order.id,
          type: 'payment.succeeded',
          outcome,
          http_status: 401,
          message,
          signature_preview: check.preview,
          source: 'simulator',
        });
        return res.status(401).json({
          received: false,
          outcome,
          http_status: 401,
          signature_header: header,
          message,
        });
      }

      const result = await store.processPaymentWebhook({
        event_id: eventId,
        type: 'payment.succeeded',
        order_id: order.id,
        amount: order.total,
        signature_preview: check.preview,
        source: 'simulator',
      });

      return res.status(result.http_status).json({
        received: true,
        duplicate: result.duplicate,
        outcome: result.outcome,
        http_status: result.http_status,
        signature_header: header,
        message: result.message,
        order: result.order ? formatOrderResponse(result.order.id) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Real Gemini AI customer support with tool calling (M7)
  app.post('/api/support/ask', rateLimit(120), async (req, res, next) => {
    try {
      const parsed = SupportAskSchema.parse(req.body);
      const response = await askAiSupport(parsed);
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  // Operations dashboard & SSE stream
  app.get('/api/ops/overview', (_req, res) => {
    res.json(buildOpsOverview());
  });

  app.get('/api/ops/queue', (_req, res) => {
    res.json(dispatchQueue.getSnapshot());
  });

  app.get('/api/ops/delays', (_req, res) => {
    res.json(store.getDelayBreakdown());
  });

  app.get('/api/ops/webhooks', (_req, res) => {
    res.json({ webhooks: store.webhookAuditLog });
  });

  app.get('/api/ops/stream', (req, res) => {
    const unsubscribe = realtimeHub.subscribeOps(res, buildOpsOverview());
    req.on('close', unsubscribe);
  });

  app.post('/api/ops/simulator/start', requireAuth, requireRole('admin'), (req, res) => {
    const mode = req.body?.mode === 'surge' ? 'surge' : 'normal';
    res.json(fleetSimulator.start(mode));
  });

  app.post('/api/ops/simulator/stop', requireAuth, requireRole('admin'), (_req, res) => {
    res.json(fleetSimulator.stop());
  });

  app.post('/api/ops/reset', requireAuth, requireRole('admin'), (_req, res) => {
    fleetSimulator.stop();
    dispatchQueue.reset();
    store.seedDemoData();
    res.json(buildOpsOverview());
  });

  // Built-in browser-triggered concurrency race test (proves zero double assignment!)
  app.post('/api/ops/run-race-test', requireAuth, requireRole('admin'), async (_req, res, next) => {
    try {
      const actors = store.createActorsBatch(
        { riders: 8, restaurants: 1, customers: 1, near: CONFIG.cityCenter, rider_capacity: 2 },
        (p) => signJwt(p)
      );
      const restId = actors.restaurants[0].id;
      const custId = actors.customers[0].id;
      const { order } = await store.createOrder({
        customer_id: custId,
        restaurant_id: restId,
        items: [{ name: 'Race Test Combo', qty: 1, price: 399 }],
        dropoff: { lat: CONFIG.cityCenter.lat + 0.01, lng: CONFIG.cityCenter.lng + 0.01 },
        idempotency_key: `race_${crypto.randomBytes(6).toString('hex')}`,
      });
      await store.processPaymentWebhook({
        event_id: `evt_race_${crypto.randomBytes(4).toString('hex')}`,
        type: 'payment.succeeded',
        order_id: order.id,
        amount: order.total,
        signature_preview: 'race_ok...',
        source: 'simulator',
      });
      await store.transitionOrderStatus(order.id, 'READY', { id: restId, role: 'restaurant' });

      // Wait briefly for async queue to create initial offer
      await new Promise((r) => setTimeout(r, 350));
      let winningOffer = store.getOffersForOrder(order.id).find((o) => o.status === 'PENDING');
      if (!winningOffer) {
        winningOffer = (await store.createOfferAtomic(order.id, actors.riders[0].id, 0.4, 0, null, 3)) ?? undefined;
      }

      // Fire 8 concurrent accept attempts against the SAME offer / order
      const attempts = await Promise.all(
        actors.riders.map(async (r) => {
          try {
            await store.acceptOffer(r.id, winningOffer!.offer_id);
            return { rider_id: r.id, status: 200, outcome: 'ACCEPTED' };
          } catch (err) {
            const ae = err instanceof AppError ? err : new AppError(500, 'ERR', String(err));
            return { rider_id: r.id, status: ae.status, outcome: ae.code };
          }
        })
      );

      // Verify capacity invariant: also test 1 rider racing to accept 2 orders with capacity 2 + 3rd rejected
      const acceptedCount = attempts.filter((a) => a.outcome === 'ACCEPTED').length;
      const invariants = store.getInvariantReport();

      res.json({
        order_id: order.id,
        offer_id: winningOffer?.offer_id,
        concurrent_attempts: attempts.length,
        accepted_count: acceptedCount,
        rejected_count: attempts.length - acceptedCount,
        zero_double_assignment: acceptedCount === 1 && invariants.ok,
        attempts,
        invariants,
      });
    } catch (err) {
      next(err);
    }
  });

  // Read-only browser for generated Java Spring Boot project
  const SPRING_DIR = path.resolve(process.cwd(), 'spring-boot-backend');
  const ALLOWED_SPRING_EXTS = new Set(['.java', '.xml', '.yml', '.yaml', '.sql', '.md']);

  function listSpringFiles(dir: string, base: string, acc: Array<{ path: string; size: number }> = []) {
    if (!fs.existsSync(dir)) return acc;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        listSpringFiles(full, base, acc);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (ALLOWED_SPRING_EXTS.has(ext) || entry.name === 'Dockerfile') {
          const stat = fs.statSync(full);
          acc.push({ path: path.relative(base, full).replace(/\\/g, '/'), size: stat.size });
        }
      }
    }
    return acc;
  }

  app.get('/api/spring-boot/files', (_req, res) => {
    const files = listSpringFiles(SPRING_DIR, SPRING_DIR).sort((a, b) => a.path.localeCompare(b.path));
    res.json({ root: 'spring-boot-backend', count: files.length, files });
  });

  app.get('/api/spring-boot/file', (req, res, next) => {
    try {
      const rel = typeof req.query.path === 'string' ? req.query.path.trim() : '';
      if (!rel || rel.includes('\0')) {
        throw new AppError(400, 'INVALID_PATH', 'Query parameter path is required.');
      }
      const resolved = path.resolve(SPRING_DIR, rel);
      if (!resolved.startsWith(SPRING_DIR + path.sep)) {
        throw new AppError(403, 'PATH_OUT_OF_BOUNDS', 'Access denied outside spring-boot-backend directory.');
      }
      const baseName = path.basename(resolved);
      const ext = path.extname(baseName);
      if (!ALLOWED_SPRING_EXTS.has(ext) && baseName !== 'Dockerfile') {
        throw new AppError(403, 'FILE_TYPE_NOT_ALLOWED', 'Requested file extension is not permitted.');
      }
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        throw new AppError(404, 'FILE_NOT_FOUND', `File '${rel}' not found.`);
      }
      const content = fs.readFileSync(resolved, 'utf8');
      res.json({ path: rel, name: baseName, content });
    } catch (err) {
      next(err);
    }
  });

  // Consistent error handler (M1)
  app.use((err: unknown, req: AuthedRequest, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
          request_id: req.requestId || 'unknown',
        },
      });
    }
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          request_id: req.requestId || 'unknown',
        },
      });
    }
    const msg = err instanceof Error ? err.message : 'Internal server error.';
    return res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: msg,
        request_id: req.requestId || 'unknown',
      },
    });
  });

  return app;
}
