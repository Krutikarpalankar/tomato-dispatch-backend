/**
 * G2 Load Simulator: Spawns 100 moving riders and 200 orders against a running
 * Tomato Dispatch Backend server, verifying zero double assignments and
 * strict rider capacity invariants under load.
 *
 * Usage:
 *   TARGET_URL=http://localhost:3000 npm run simulate
 */
import crypto from 'crypto';

const BASE = (process.env.TARGET_URL || 'http://localhost:3000').replace(/\/$/, '');
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const RIDER_COUNT = Number(process.env.SIM_RIDERS) || 100;
const ORDER_COUNT = Number(process.env.SIM_ORDERS) || 200;
const CENTER = { lat: 12.9716, lng: 77.5946 };

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

function signWebhook(body: string, secret: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function main() {
  console.log(`Starting Tomato load simulator against ${BASE}`);
  console.log(`Actors: ${RIDER_COUNT} riders, 12 restaurants, 40 customers | Orders: ${ORDER_COUNT}`);

  const actorsRes = await api<{
    riders: Array<{ id: string; token: string; capacity: number }>;
    restaurants: Array<{ id: string; token: string }>;
    customers: Array<{ id: string; token: string }>;
  }>('/api/eval/actors', {
    method: 'POST',
    body: JSON.stringify({
      riders: RIDER_COUNT,
      restaurants: 12,
      customers: 40,
      near: CENTER,
      rider_capacity: 2,
    }),
  });

  if (actorsRes.status !== 200) {
    throw new Error(`Failed to spawn eval actors: HTTP ${actorsRes.status}`);
  }

  const { riders, restaurants, customers } = actorsRes.data;
  const riderCoords = riders.map(() => ({
    lat: CENTER.lat + (Math.random() - 0.5) * 0.04,
    lng: CENTER.lng + (Math.random() - 0.5) * 0.04,
  }));

  // Background GPS ping loop (simulating moving riders)
  let pingsSent = 0;
  const pingInterval = setInterval(() => {
    void Promise.all(
      riders.map(async (r, i) => {
        riderCoords[i].lat += (Math.random() - 0.5) * 0.0012;
        riderCoords[i].lng += (Math.random() - 0.5) * 0.0012;
        await api(`/api/riders/${r.id}/location`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${r.token}` },
          body: JSON.stringify({
            lat: riderCoords[i].lat,
            lng: riderCoords[i].lng,
            speed_kmh: 22 + Math.random() * 10,
          }),
        });
        pingsSent += 1;
      })
    );
  }, 2500);

  // Create orders in batches of 20
  let created = 0;
  let paid = 0;
  let readied = 0;
  const adminTokenRes = await api<{ token: string }>('/api/auth/token', {
    method: 'POST',
    body: JSON.stringify({ role: 'admin', actor_id: 'sim_admin' }),
  });
  const adminToken = adminTokenRes.data.token;

  for (let start = 0; start < ORDER_COUNT; start += 20) {
    const batch = Array.from({ length: Math.min(20, ORDER_COUNT - start) }, (_, j) => start + j);
    await Promise.all(
      batch.map(async (idx) => {
        const cust = customers[idx % customers.length];
        const rest = restaurants[idx % restaurants.length];
        const idemKey = `sim_${Date.now()}_${idx}_${crypto.randomBytes(3).toString('hex')}`;
        const orderRes = await api<{ id: string; total: number }>('/api/orders', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cust.token}`,
            'Idempotency-Key': idemKey,
          },
          body: JSON.stringify({
            restaurant_id: rest.id,
            items: [{ name: 'Simulator Meal', qty: 1, price: 250 + (idx % 5) * 50 }],
            dropoff: {
              lat: CENTER.lat + (Math.random() - 0.5) * 0.035,
              lng: CENTER.lng + (Math.random() - 0.5) * 0.035,
            },
          }),
        });
        if (orderRes.status === 201 || orderRes.status === 200) {
          created += 1;
          const orderId = orderRes.data.id;
          const total = orderRes.data.total;

          if (WEBHOOK_SECRET) {
            const raw = JSON.stringify({
              id: `evt_sim_${idx}_${crypto.randomBytes(3).toString('hex')}`,
              type: 'payment.succeeded',
              data: { order_id: orderId, amount: total },
            });
            const payRes = await api('/api/payments/webhook', {
              method: 'POST',
              headers: { 'X-Signature': signWebhook(raw, WEBHOOK_SECRET) },
              body: raw,
            });
            if (payRes.status === 200) paid += 1;
          } else {
            const payRes = await api('/api/payments/simulate-webhook', {
              method: 'POST',
              headers: { Authorization: `Bearer ${adminToken}` },
              body: JSON.stringify({ order_id: orderId, mode: 'valid' }),
            });
            if (payRes.status === 200) paid += 1;
          }

          const readyRes = await api(`/api/orders/${orderId}/status`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${rest.token}` },
            body: JSON.stringify({ status: 'READY' }),
          });
          if (readyRes.status === 200) readied += 1;
        }
      })
    );
  }

  // Poll rider offers and accept them for 8 seconds
  let accepted = 0;
  let conflicts = 0;
  const endAt = Date.now() + 8000;
  while (Date.now() < endAt) {
    await Promise.all(
      riders.map(async (r) => {
        const offersRes = await api<{ offers: Array<{ offer_id: string; order_id: string }> }>(
          `/api/riders/${r.id}/offers`,
          { headers: { Authorization: `Bearer ${r.token}` } }
        );
        for (const o of offersRes.data.offers || []) {
          const acc = await api(`/api/riders/${r.id}/offers/${o.offer_id}/accept`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${r.token}` },
          });
          if (acc.status === 200) accepted += 1;
          else conflicts += 1;
        }
      })
    );
    await new Promise((r) => setTimeout(r, 400));
  }

  clearInterval(pingInterval);

  const health = await api<{ invariants: { ok: boolean; double_assigned_orders: string[]; over_capacity_riders: string[] } }>(
    '/api/health'
  );

  console.log('\n--- Simulation Summary ---');
  console.log(`Orders created: ${created}/${ORDER_COUNT}`);
  console.log(`Webhooks verified: ${paid}`);
  console.log(`Orders marked READY: ${readied}`);
  console.log(`GPS pings ingested: ${pingsSent}`);
  console.log(`Offers accepted: ${accepted} | Safely rejected conflicts: ${conflicts}`);
  console.log(`Invariant OK: ${health.data.invariants.ok}`);
  console.log(`Double-assigned orders: ${health.data.invariants.double_assigned_orders.length}`);
  console.log(`Over-capacity riders: ${health.data.invariants.over_capacity_riders.length}`);

  if (!health.data.invariants.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
