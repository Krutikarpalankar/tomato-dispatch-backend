import { CONFIG } from './config.ts';

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Tomato Dispatch Backend API',
    version: '1.0.0',
    description:
      'High-concurrency food delivery dispatch backend supporting JWT RBAC, strict order FSM, idempotency keys, geospatial rider indexing (60s offline detection), async offer queue (30s expiry & retry), atomic dual-lock assignment, realtime SSE tracking with ETA, HMAC-SHA256 payment webhooks, and Gemini tool-calling AI support.',
  },
  servers: [{ url: '/', description: 'Current Deployment' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {},
              request_id: { type: 'string' },
            },
            required: ['code', 'message', 'request_id'],
          },
        },
      },
      Order: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: {
            type: 'string',
            enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
          },
          payment_status: { type: 'string', enum: ['PENDING', 'PAID', 'FAILED', 'REFUNDED'] },
          total: { type: 'number' },
          subtotal: { type: 'number' },
          surge_multiplier: { type: 'number' },
          assigned_rider_id: { type: ['string', 'null'] },
          batch_group_id: { type: ['string', 'null'] },
          eta: { type: ['object', 'null'] },
        },
        required: ['id', 'status', 'total'],
      },
    },
  },
  paths: {
    '/api/eval/actors': {
      post: {
        summary: 'Test Hook: Spawn evaluation actors with JWT tokens',
        description:
          'Creates riders, restaurants, and customers near the supplied coordinates. Controlled by ENABLE_EVAL_HOOKS env flag.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['riders', 'restaurants', 'customers', 'near'],
                properties: {
                  riders: { type: 'integer', minimum: 1, maximum: 500 },
                  restaurants: { type: 'integer', minimum: 1, maximum: 100 },
                  customers: { type: 'integer', minimum: 1, maximum: 200 },
                  rider_capacity: { type: 'integer', minimum: 1, maximum: 10, default: 2 },
                  near: {
                    type: 'object',
                    required: ['lat', 'lng'],
                    properties: { lat: { type: 'number' }, lng: { type: 'number' } },
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Actors and JWT tokens returned',
            content: {
              'application/json': {
                example: {
                  riders: [{ id: 'rid_a1b2', token: '<jwt>', capacity: 2 }],
                  restaurants: [{ id: 'rest_c3d4', token: '<jwt>' }],
                  customers: [{ id: 'cust_e5f6', token: '<jwt>' }],
                },
              },
            },
          },
        },
      },
    },
    '/api/orders': {
      post: {
        summary: 'Create order (Idempotent)',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string' },
            description: 'Unique client key preventing duplicate orders on retries.',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['restaurant_id', 'items', 'dropoff'],
                properties: {
                  customer_id: { type: 'string' },
                  restaurant_id: { type: 'string' },
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['name', 'qty', 'price'],
                      properties: {
                        name: { type: 'string' },
                        qty: { type: 'integer', minimum: 1 },
                        price: { type: 'number', minimum: 0 },
                      },
                    },
                  },
                  dropoff: {
                    type: 'object',
                    required: ['lat', 'lng'],
                    properties: { lat: { type: 'number' }, lng: { type: 'number' } },
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Order created' },
          '200': { description: 'Idempotent replay returning original order' },
        },
      },
      get: {
        summary: 'List orders',
        parameters: [{ name: 'status', in: 'query', schema: { type: 'string' } }],
        responses: { '200': { description: 'Array of orders' } },
      },
    },
    '/api/orders/{id}': {
      get: {
        summary: 'Get order details with timeline, rider, and ETA',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order object' }, '404': { description: 'Order not found' } },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        summary: 'Transition order state machine',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: {
                  status: {
                    type: 'string',
                    enum: ['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
                  },
                  reason: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Updated order. On READY, order is enqueued to async dispatch worker.' },
          '402': { description: 'Payment required before ACCEPTED' },
          '409': { description: 'Illegal state machine transition' },
        },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        summary: 'Subscribe to live order tracking (SSE)',
        description:
          'Streams `snapshot`, `status`, `location`, `eta`, `offer`, and `heartbeat` Server-Sent Events. Accepts Authorization Bearer header or `?token=<jwt>` query parameter.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'token', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'text/event-stream' } },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        summary: 'Ingest rider GPS ping (every 5s)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['lat', 'lng'],
                properties: {
                  lat: { type: 'number' },
                  lng: { type: 'number' },
                  heading_deg: { type: 'number' },
                  speed_kmh: { type: 'number' },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Location updated in GeoIndex; live ETAs pushed to subscribers.' } },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        summary: 'Test Hook: List active pending offers for a rider',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Pending offers for rider',
            content: {
              'application/json': {
                example: {
                  offers: [{ offer_id: 'ofr_1234', order_id: 'ord_5678', expires_at: '2026-12-24T11:00:00.000Z' }],
                },
              },
            },
          },
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        summary: 'Atomically accept a dispatch offer',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Offer accepted and rider assigned atomically' },
          '409': { description: 'OFFER_EXPIRED, ORDER_ALREADY_ASSIGNED, or RIDER_AT_CAPACITY' },
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/decline': {
      post: {
        summary: 'Decline a pending offer and trigger immediate async retry',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Offer declined and re-queued' } },
      },
    },
    '/api/payments/webhook': {
      post: {
        summary: 'Signed payment webhook (HMAC-SHA256)',
        description:
          'Header `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`. Rejects forged signatures, expired timestamps (>300s drift), and deduplicates replayed event IDs.',
        parameters: [
          { name: 'X-Signature', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['id', 'type', 'data'],
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string', enum: ['payment.succeeded', 'payment.failed'] },
                  data: {
                    type: 'object',
                    required: ['order_id', 'amount'],
                    properties: {
                      order_id: { type: 'string' },
                      amount: { type: 'number' },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Processed or idempotently ignored duplicate' },
          '401': { description: 'Forged signature or expired timestamp' },
        },
      },
    },
    '/api/support/ask': {
      post: {
        summary: 'AI customer support grounded in real order data via tool calls',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['question'],
                properties: {
                  question: { type: 'string' },
                  order_id: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Grounded answer, executed tool traces, and recorded delay classification' },
        },
      },
    },
  },
};

export function renderDocsHtml(): string {
  const paths = Object.entries(openApiSpec.paths);
  const rows = paths
    .flatMap(([path, methods]) =>
      Object.entries(methods as Record<string, { summary?: string; description?: string; security?: unknown[] }>).map(
        ([method, info]) => {
          const color =
            method === 'get'
              ? '#0369a1'
              : method === 'post'
              ? '#15803d'
              : '#b45309';
          const bg =
            method === 'get'
              ? '#f0f9ff'
              : method === 'post'
              ? '#f0fdf4'
              : '#fffbeb';
          return `
            <div class="endpoint">
              <div class="endpoint-head">
                <span class="method" style="color:${color};background:${bg}">${method.toUpperCase()}</span>
                <code class="path">${path}</code>
                ${info.security ? '<span class="auth">JWT</span>' : '<span class="auth public">Public / Hook</span>'}
              </div>
              <div class="summary">${info.summary ?? ''}</div>
              ${info.description ? `<div class="desc">${info.description}</div>` : ''}
            </div>`;
        }
      )
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Tomato Dispatch API Docs — OpenAPI 3.1</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 40px 24px; }
    .container { max-width: 960px; margin: 0 auto; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #e2e8f0; padding-bottom: 20px; margin-bottom: 28px; }
    h1 { font-size: 24px; margin: 0; letter-spacing: -0.02em; }
    .links a { color: #dc2626; text-decoration: none; font-size: 14px; font-weight: 600; margin-left: 16px; }
    .meta { color: #475569; font-size: 14px; line-height: 1.6; margin-bottom: 28px; }
    .endpoint { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px 20px; margin-bottom: 12px; }
    .endpoint-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .method { font-family: ui-monospace, monospace; font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 4px; }
    .path { font-family: ui-monospace, monospace; font-size: 14px; font-weight: 600; color: #0f172a; }
    .auth { margin-left: auto; font-size: 12px; color: #64748b; }
    .summary { font-size: 14px; font-weight: 600; margin-top: 8px; color: #1e293b; }
    .desc { font-size: 13px; color: #475569; margin-top: 4px; line-height: 1.5; }
    pre { background: #0f172a; color: #e2e8f0; padding: 16px; border-radius: 8px; overflow-x: auto; font-size: 12px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>Tomato Dispatch API Reference</h1>
      <div class="links">
        <a href="/openapi.json">OpenAPI JSON</a>
        <a href="/">Open Console</a>
      </div>
    </header>
    <p class="meta">
      OpenAPI 3.1.0 specification for Tomato Dispatch Backend. Offer TTL: <strong>${Math.round(CONFIG.offerTtlMs / 1000)}s</strong> ·
      Rider offline threshold: <strong>${Math.round(CONFIG.riderOfflineAfterMs / 1000)}s</strong> ·
      Eval hooks enabled: <strong>${CONFIG.enableEvalHooks}</strong>.
    </p>
    ${rows}
    <h2 style="font-size:16px;margin-top:32px">Webhook Signature Example</h2>
    <pre>TS=$(date +%s)
BODY='{"id":"evt_123","type":"payment.succeeded","data":{"order_id":"ord_1004","amount":675}}'
SIG=$(printf "%s.%s" "$TS" "$BODY" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | awk '{print $2}')
curl -X POST /api/payments/webhook \\
  -H "Content-Type: application/json" \\
  -H "X-Signature: t=$TS,v1=$SIG" \\
  -d "$BODY"</pre>
  </div>
</body>
</html>`;
}
