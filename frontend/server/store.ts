import crypto from 'crypto';
import { CONFIG } from './config.ts';
import { calculateEta } from './eta.ts';
import { GeoIndex, haversineKm } from './geo.ts';
import { realtimeHub } from './realtime.ts';
import {
  AppError,
  LEGAL_TRANSITIONS,
  type Customer,
  type DelayCategory,
  type DispatchEventLog,
  type DispatchOffer,
  type InvariantReport,
  type LatLng,
  type Order,
  type OrderItem,
  type OrderStatus,
  type QueueMetrics,
  type Restaurant,
  type Rider,
  type Role,
  type SurgeInfo,
  type WebhookAuditRecord,
} from './types.ts';

function shortId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

class AsyncMutex {
  private locks = new Map<string, Promise<void>>();

  async runExclusive<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = prev.then(() => next);
    this.locks.set(key, chain);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === chain) {
        this.locks.delete(key);
      }
    }
  }
}

export class DispatchStore {
  orders = new Map<string, Order>();
  riders = new Map<string, Rider>();
  restaurants = new Map<string, Restaurant>();
  customers = new Map<string, Customer>();
  offers = new Map<string, DispatchOffer>();
  ordersByIdempotencyKey = new Map<string, string>();
  processedWebhookEventIds = new Set<string>();
  webhookAuditLog: WebhookAuditRecord[] = [];
  eventLog: DispatchEventLog[] = [];
  geo = new GeoIndex();

  private mutex = new AsyncMutex();
  private metrics: Omit<QueueMetrics, 'queued' | 'processing' | 'completed' | 'dlq' | 'worker_running'> = {
    total_enqueued: 0,
    total_retries: 0,
    offers_created: 0,
    offers_accepted: 0,
    offers_expired: 0,
    offers_declined: 0,
    batched_assignments: 0,
    double_assignment_prevented: 0,
    capacity_rejections: 0,
    late_accept_rejections: 0,
  };

  private onEnqueueReady?: (orderId: string, reason: 'ORDER_READY' | 'OFFER_EXPIRED' | 'OFFER_DECLINED' | 'RETRY_BACKOFF' | 'MANUAL_REQUEUE', delayMs?: number) => void;
  private onOpsDirty?: () => void;

  setHooks(hooks: {
    onEnqueueReady: (orderId: string, reason: 'ORDER_READY' | 'OFFER_EXPIRED' | 'OFFER_DECLINED' | 'RETRY_BACKOFF' | 'MANUAL_REQUEUE', delayMs?: number) => void;
    onOpsDirty: () => void;
  }) {
    this.onEnqueueReady = hooks.onEnqueueReady;
    this.onOpsDirty = hooks.onOpsDirty;
  }

  logEvent(kind: DispatchEventLog['kind'], message: string, order_id?: string, rider_id?: string) {
    const entry: DispatchEventLog = {
      id: shortId('evt'),
      at: new Date().toISOString(),
      kind,
      message,
      order_id,
      rider_id,
    };
    this.eventLog.unshift(entry);
    if (this.eventLog.length > 200) {
      this.eventLog.length = 200;
    }
    this.onOpsDirty?.();
  }

  incrementMetric(
    key:
      | 'total_enqueued'
      | 'total_retries'
      | 'offers_created'
      | 'offers_accepted'
      | 'offers_expired'
      | 'offers_declined'
      | 'batched_assignments'
      | 'double_assignment_prevented'
      | 'capacity_rejections'
      | 'late_accept_rejections'
  ) {
    this.metrics[key] += 1;
  }

  getCounters() {
    return { ...this.metrics };
  }

  seedDemoData() {
    this.clearAll();
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    const restaurants: Restaurant[] = [
      { id: 'rest_truffle', name: 'Truffles Indiranagar', cuisine: 'Burgers & Grill', lat: 12.9784, lng: 77.6408, avg_prep_min: 12 },
      { id: 'rest_mtr', name: 'MTR 1924 Koramangala', cuisine: 'South Indian', lat: 12.9352, lng: 77.6245, avg_prep_min: 8 },
      { id: 'rest_brik', name: 'Brik Oven Church St', cuisine: 'Woodfired Pizza', lat: 12.9756, lng: 77.6062, avg_prep_min: 14 },
      { id: 'rest_spice', name: 'Spice Route HSR', cuisine: 'Coastal Curry', lat: 12.9121, lng: 77.6446, avg_prep_min: 11 },
    ];
    for (const r of restaurants) this.restaurants.set(r.id, r);

    const customers: Customer[] = [
      { id: 'cust_ananya', name: 'Ananya Rao', lat: 12.9682, lng: 77.6321 },
      { id: 'cust_rohan', name: 'Rohan Mehta', lat: 12.9488, lng: 77.6119 },
      { id: 'cust_priya', name: 'Priya Iyer', lat: 12.9612, lng: 77.5955 },
      { id: 'cust_vikram', name: 'Vikram Nair', lat: 12.9278, lng: 77.6362 },
    ];
    for (const c of customers) this.customers.set(c.id, c);

    const riderSeeds = [
      { id: 'rid_arjun', name: 'Arjun Kumar', vehicle: 'EV Scooter', lat: 12.9742, lng: 77.6362, cap: 2, ageMs: 2_000 },
      { id: 'rid_meera', name: 'Meera Nair', vehicle: 'Bike', lat: 12.9415, lng: 77.6212, cap: 2, ageMs: 4_000 },
      { id: 'rid_kabir', name: 'Kabir Singh', vehicle: 'EV Scooter', lat: 12.9711, lng: 77.6122, cap: 2, ageMs: 3_000 },
      { id: 'rid_divya', name: 'Divya S', vehicle: 'Scooter', lat: 12.9605, lng: 77.6291, cap: 2, ageMs: 5_000 },
      { id: 'rid_sandeep', name: 'Sandeep Joshi', vehicle: 'Bike', lat: 12.9205, lng: 77.6391, cap: 2, ageMs: 1_000 },
      { id: 'rid_farhan', name: 'Farhan Ali', vehicle: 'EV Scooter', lat: 12.9821, lng: 77.6251, cap: 2, ageMs: 6_000 },
      { id: 'rid_pooja', name: 'Pooja Verma', vehicle: 'Scooter', lat: 12.9531, lng: 77.5985, cap: 2, ageMs: 3_000 },
      { id: 'rid_nikhil', name: 'Nikhil Rao', vehicle: 'Bike', lat: 12.9312, lng: 77.6041, cap: 2, ageMs: 7_000 },
      { id: 'rid_ravi', name: 'Ravi Teja', vehicle: 'EV Scooter', lat: 12.9665, lng: 77.6481, cap: 2, ageMs: 72_000 }, // stale -> offline
      { id: 'rid_sonali', name: 'Sonali Das', vehicle: 'Bike', lat: 12.9462, lng: 77.6412, cap: 2, ageMs: 9_000 },
    ];
    for (const rs of riderSeeds) {
      const lastPingMs = now - rs.ageMs;
      const isOffline = rs.ageMs > CONFIG.riderOfflineAfterMs;
      const rider: Rider = {
        id: rs.id,
        name: rs.name,
        vehicle: rs.vehicle,
        lat: rs.lat,
        lng: rs.lng,
        heading_deg: Math.floor(Math.random() * 360),
        speed_kmh: isOffline ? 0 : 21 + Math.round(Math.random() * 9),
        capacity: rs.cap,
        active_order_ids: [],
        status: isOffline ? 'offline' : 'available',
        last_ping_at: new Date(lastPingMs).toISOString(),
        last_ping_ms: lastPingMs,
        ping_count: isOffline ? 4 : 18,
        completed_deliveries: Math.floor(Math.random() * 14) + 3,
        earnings: Math.round((Math.random() * 900 + 450) * 100) / 100,
      };
      this.riders.set(rider.id, rider);
      if (!isOffline) {
        this.geo.geoAdd(rider.id, rider.lat, rider.lng, lastPingMs);
      }
    }

    // Seed diverse orders showing the full state machine lifecycle
    const order1 = this.createOrderSync({
      id: 'ord_1001',
      customer_id: 'cust_ananya',
      restaurant_id: 'rest_truffle',
      items: [
        { name: 'All American Cheese Burger', qty: 2, price: 295 },
        { name: 'Peri Peri Fries', qty: 1, price: 165 },
      ],
      dropoff: { lat: 12.9682, lng: 77.6321 },
      idempotency_key: 'seed-idem-1001',
      createdAtMs: now - 26 * 60_000,
    });
    order1.payment_status = 'PAID';
    order1.status = 'PICKED_UP';
    order1.accepted_at = new Date(now - 24 * 60_000).toISOString();
    order1.ready_at = new Date(now - 14 * 60_000).toISOString();
    order1.picked_up_at = new Date(now - 8 * 60_000).toISOString();
    order1.assigned_rider_id = 'rid_arjun';
    order1.dispatch_attempts = 1;
    order1.attempted_rider_ids = ['rid_arjun'];
    order1.promised_at = new Date(now - 2 * 60_000).toISOString(); // slightly late -> great for AI support demo!
    const arjun = this.riders.get('rid_arjun')!;
    arjun.active_order_ids.push(order1.id);
    arjun.status = 'busy';
    arjun.lat = 12.9718;
    arjun.lng = 77.6352;
    this.geo.geoAdd(arjun.id, arjun.lat, arjun.lng, now - 1500);
    order1.eta = calculateEta(order1, arjun, 1.0);
    order1.timeline.push(
      { at: order1.accepted_at, type: 'payment', status: 'ACCEPTED', message: 'Signed payment webhook verified (payment.succeeded).' },
      { at: order1.ready_at, type: 'status', status: 'READY', message: 'Food ready. Enqueued to async dispatch worker.' },
      { at: new Date(now - 12 * 60_000).toISOString(), type: 'offer', message: 'Offer accepted by Arjun Kumar in 11s.' },
      { at: order1.picked_up_at, type: 'status', status: 'PICKED_UP', message: 'Rider picked up order from Truffles Indiranagar.' }
    );

    const order2 = this.createOrderSync({
      id: 'ord_1002',
      customer_id: 'cust_rohan',
      restaurant_id: 'rest_mtr',
      items: [
        { name: 'Masala Dosa', qty: 2, price: 145 },
        { name: 'Filter Coffee', qty: 2, price: 60 },
      ],
      dropoff: { lat: 12.9488, lng: 77.6119 },
      idempotency_key: 'seed-idem-1002',
      createdAtMs: now - 18 * 60_000,
    });
    order2.payment_status = 'PAID';
    order2.status = 'READY';
    order2.accepted_at = new Date(now - 17 * 60_000).toISOString();
    order2.ready_at = new Date(now - 2 * 60_000).toISOString();
    order2.promised_at = new Date(now + 12 * 60_000).toISOString();
    order2.eta = calculateEta(order2, null, 1.0);
    order2.timeline.push(
      { at: order2.accepted_at, type: 'payment', status: 'ACCEPTED', message: 'Payment webhook verified. Kitchen started prep.' },
      { at: order2.ready_at, type: 'status', status: 'READY', message: 'Order marked READY — awaiting nearest rider acceptance.' }
    );
    this.onEnqueueReady?.(order2.id, 'ORDER_READY', 300);

    const order3 = this.createOrderSync({
      id: 'ord_1003',
      customer_id: 'cust_priya',
      restaurant_id: 'rest_brik',
      items: [
        { name: 'Burrata Margherita Pizza', qty: 1, price: 545 },
        { name: 'Garlic Knots', qty: 1, price: 210 },
      ],
      dropoff: { lat: 12.9612, lng: 77.5955 },
      idempotency_key: 'seed-idem-1003',
      createdAtMs: now - 9 * 60_000,
    });
    order3.payment_status = 'PAID';
    order3.status = 'ACCEPTED';
    order3.accepted_at = new Date(now - 8 * 60_000).toISOString();
    order3.promised_at = new Date(now + 22 * 60_000).toISOString();
    order3.eta = calculateEta(order3, null, 1.0);
    order3.timeline.push({
      at: order3.accepted_at,
      type: 'payment',
      status: 'ACCEPTED',
      message: 'Payment succeeded. Kitchen preparing order.',
    });

    const order4 = this.createOrderSync({
      id: 'ord_1004',
      customer_id: 'cust_vikram',
      restaurant_id: 'rest_spice',
      items: [
        { name: 'Mangalorean Fish Curry', qty: 1, price: 420 },
        { name: 'Appam Basket', qty: 2, price: 110 },
      ],
      dropoff: { lat: 12.9278, lng: 77.6362 },
      idempotency_key: 'seed-idem-1004',
      createdAtMs: now - 3 * 60_000,
    });
    order4.promised_at = new Date(now + 30 * 60_000).toISOString();
    order4.eta = calculateEta(order4, null, 1.0);

    const order5 = this.createOrderSync({
      id: 'ord_1005',
      customer_id: 'cust_ananya',
      restaurant_id: 'rest_brik',
      items: [{ name: 'Truffle Mushroom Pizza', qty: 1, price: 620 }],
      dropoff: { lat: 12.9668, lng: 77.6285 },
      idempotency_key: 'seed-idem-1005',
      createdAtMs: now - 42 * 60_000,
    });
    order5.payment_status = 'PAID';
    order5.status = 'DELIVERED';
    order5.accepted_at = new Date(now - 40 * 60_000).toISOString();
    order5.ready_at = new Date(now - 28 * 60_000).toISOString();
    order5.picked_up_at = new Date(now - 22 * 60_000).toISOString();
    order5.delivered_at = new Date(now - 9 * 60_000).toISOString();
    order5.assigned_rider_id = 'rid_kabir';
    order5.eta = calculateEta(order5, this.riders.get('rid_kabir')!, 1.0);
    order5.timeline.push(
      { at: order5.accepted_at, type: 'payment', status: 'ACCEPTED', message: 'Payment verified.' },
      { at: order5.ready_at, type: 'status', status: 'READY', message: 'Order ready for pickup.' },
      { at: order5.picked_up_at, type: 'status', status: 'PICKED_UP', message: 'Picked up by Kabir Singh.' },
      { at: order5.delivered_at, type: 'status', status: 'DELIVERED', message: 'Delivered to customer on time.' }
    );

    this.webhookAuditLog = [
      {
        id: shortId('wh'),
        event_id: 'evt_pay_seed_1001',
        order_id: 'ord_1001',
        type: 'payment.succeeded',
        outcome: 'accepted',
        http_status: 200,
        message: 'HMAC-SHA256 verified; order transitioned PLACED → ACCEPTED.',
        received_at: order1.accepted_at,
        signature_preview: '9a4f2d88b1c3...',
        source: 'external',
      },
      {
        id: shortId('wh'),
        event_id: 'evt_pay_seed_1002',
        order_id: 'ord_1002',
        type: 'payment.succeeded',
        outcome: 'accepted',
        http_status: 200,
        message: 'HMAC-SHA256 verified; order transitioned PLACED → ACCEPTED.',
        received_at: order2.accepted_at,
        signature_preview: '3b12c70e54aa...',
        source: 'external',
      },
    ];
    this.processedWebhookEventIds.add('evt_pay_seed_1001');
    this.processedWebhookEventIds.add('evt_pay_seed_1002');

    this.logEvent('status', 'Seeded Bangalore city fleet (10 riders, 4 restaurants, 5 orders).');
    this.logEvent('offline', 'Rider Ravi Teja silent >60s — automatically marked offline.', undefined, 'rid_ravi');
    this.logEvent('queue', `Order ${order2.id} ready — queued for asynchronous dispatch.`, order2.id);
    this.logEvent('webhook', `Payment verified for ${order1.id} (${nowIso.slice(11, 19)} UTC).`, order1.id);
  }

  clearAll() {
    this.orders.clear();
    this.riders.clear();
    this.restaurants.clear();
    this.customers.clear();
    this.offers.clear();
    this.ordersByIdempotencyKey.clear();
    this.processedWebhookEventIds.clear();
    this.webhookAuditLog = [];
    this.eventLog = [];
    this.geo.clear();
    this.metrics = {
      total_enqueued: 0,
      total_retries: 0,
      offers_created: 0,
      offers_accepted: 0,
      offers_expired: 0,
      offers_declined: 0,
      batched_assignments: 0,
      double_assignment_prevented: 0,
      capacity_rejections: 0,
      late_accept_rejections: 0,
    };
  }

  getSurgeInfo(): SurgeInfo {
    let demand = 0;
    for (const o of this.orders.values()) {
      if (o.status === 'READY' && !o.assigned_rider_id) demand += 2;
      else if (o.status === 'ACCEPTED') demand += 1;
    }
    let supply = 0;
    for (const r of this.riders.values()) {
      if (r.status !== 'offline' && r.active_order_ids.length < r.capacity) {
        supply += r.capacity - r.active_order_ids.length;
      }
    }
    const ratio = supply === 0 ? (demand > 0 ? 3.5 : 0) : demand / supply;
    let multiplier = 1.0;
    let level: SurgeInfo['level'] = 'normal';
    if (ratio >= 2.2) {
      multiplier = 2.0;
      level = 'peak';
    } else if (ratio >= 1.4) {
      multiplier = 1.5;
      level = 'high';
    } else if (ratio >= 0.8) {
      multiplier = 1.25;
      level = 'moderate';
    }
    return {
      multiplier,
      demand_count: demand,
      supply_count: supply,
      ratio: Number(ratio.toFixed(2)),
      level,
      updated_at: new Date().toISOString(),
    };
  }

  private createOrderSync(input: {
    id?: string;
    customer_id: string;
    restaurant_id: string;
    items: OrderItem[];
    dropoff: LatLng;
    idempotency_key: string;
    createdAtMs?: number;
  }): Order {
    const rest = this.restaurants.get(input.restaurant_id);
    const pickup = rest ? { lat: rest.lat, lng: rest.lng } : { ...CONFIG.cityCenter };
    const subtotal = roundMoney(input.items.reduce((sum, i) => sum + i.price * i.qty, 0));
    const surge = this.getSurgeInfo();
    const deliveryFee = roundMoney(35 * surge.multiplier);
    const total = roundMoney(subtotal + deliveryFee);
    const createdMs = input.createdAtMs ?? Date.now();
    const createdIso = new Date(createdMs).toISOString();
    const id = input.id ?? shortId('ord');

    const order: Order = {
      id,
      customer_id: input.customer_id,
      restaurant_id: input.restaurant_id,
      assigned_rider_id: null,
      status: 'PLACED',
      payment_status: 'PENDING',
      items: input.items,
      subtotal,
      surge_multiplier: surge.multiplier,
      delivery_fee: deliveryFee,
      total,
      pickup,
      dropoff: input.dropoff,
      idempotency_key: input.idempotency_key,
      batch_group_id: null,
      created_at: createdIso,
      updated_at: createdIso,
      accepted_at: null,
      ready_at: null,
      picked_up_at: null,
      delivered_at: null,
      cancelled_at: null,
      promised_at: new Date(createdMs + 28 * 60_000).toISOString(),
      dispatch_attempts: 0,
      attempted_rider_ids: [],
      eta: null,
      delay_classification: null,
      timeline: [
        {
          at: createdIso,
          type: 'status',
          status: 'PLACED',
          message: `Order placed (Idempotency-Key: ${input.idempotency_key}). Awaiting payment confirmation.`,
          actor_id: input.customer_id,
          actor_role: 'customer',
        },
      ],
    };
    order.eta = calculateEta(order, null, surge.multiplier);
    this.orders.set(order.id, order);
    this.ordersByIdempotencyKey.set(order.idempotency_key, order.id);
    return order;
  }

  async createOrder(input: {
    customer_id: string;
    restaurant_id: string;
    items: OrderItem[];
    dropoff: LatLng;
    idempotency_key: string;
  }): Promise<{ order: Order; replayed: boolean }> {
    return this.mutex.runExclusive(`idem:${input.idempotency_key}`, () => {
      const existingId = this.ordersByIdempotencyKey.get(input.idempotency_key);
      if (existingId) {
        const existing = this.orders.get(existingId);
        if (existing) {
          return { order: existing, replayed: true };
        }
      }
      const order = this.createOrderSync(input);
      this.logEvent('status', `Order ${order.id} placed (₹${order.total.toFixed(0)}).`, order.id);
      return { order, replayed: false };
    });
  }

  async transitionOrderStatus(
    orderId: string,
    nextStatus: OrderStatus,
    actor: { id: string; role: Role },
    options?: { reason?: string; bypassPaymentCheck?: boolean }
  ): Promise<Order> {
    return this.mutex.runExclusive(`order:${orderId}`, async () => {
      const order = this.orders.get(orderId);
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', `Order '${orderId}' not found.`);
      }
      if (order.status === nextStatus) {
        return order;
      }

      const allowed = LEGAL_TRANSITIONS[order.status];
      if (!allowed.includes(nextStatus)) {
        throw new AppError(
          409,
          'ILLEGAL_STATE_TRANSITION',
          `Cannot transition order '${orderId}' from '${order.status}' to '${nextStatus}'. Legal next states: ${allowed.join(', ') || 'none'}.`
        );
      }

      // M6: Order may only be accepted after payment succeeds
      if (nextStatus === 'ACCEPTED' && order.payment_status !== 'PAID' && !options?.bypassPaymentCheck) {
        throw new AppError(
          402,
          'PAYMENT_REQUIRED',
          `Order '${orderId}' cannot move to ACCEPTED before payment succeeds (current payment_status: ${order.payment_status}).`
        );
      }

      if (nextStatus === 'PICKED_UP' && !order.assigned_rider_id) {
        throw new AppError(
          409,
          'NO_RIDER_ASSIGNED',
          `Order '${orderId}' cannot move to PICKED_UP before a rider is assigned.`
        );
      }

      const nowIso = new Date().toISOString();
      const prevStatus = order.status;
      order.status = nextStatus;
      order.updated_at = nowIso;

      if (nextStatus === 'ACCEPTED') order.accepted_at = nowIso;
      if (nextStatus === 'READY') order.ready_at = nowIso;
      if (nextStatus === 'PICKED_UP') order.picked_up_at = nowIso;
      if (nextStatus === 'DELIVERED') order.delivered_at = nowIso;
      if (nextStatus === 'CANCELLED') order.cancelled_at = nowIso;

      // Release rider slot on terminal states
      if ((nextStatus === 'DELIVERED' || nextStatus === 'CANCELLED') && order.assigned_rider_id) {
        const rider = this.riders.get(order.assigned_rider_id);
        if (rider) {
          rider.active_order_ids = rider.active_order_ids.filter((id) => id !== order.id);
          if (rider.status !== 'offline') {
            rider.status = rider.active_order_ids.length > 0 ? 'busy' : 'available';
          }
          if (nextStatus === 'DELIVERED') {
            rider.completed_deliveries += 1;
            rider.earnings = roundMoney(rider.earnings + Math.max(30, order.delivery_fee * 0.85));
          }
        }
      }

      // Supersede any pending offers on cancellation
      if (nextStatus === 'CANCELLED') {
        for (const offer of this.offers.values()) {
          if (offer.order_id === order.id && offer.status === 'PENDING') {
            offer.status = 'SUPERSEDED';
            offer.responded_at = nowIso;
          }
        }
      }

      const rider = order.assigned_rider_id ? this.riders.get(order.assigned_rider_id) ?? null : null;
      order.eta = calculateEta(order, rider, this.getSurgeInfo().multiplier);

      order.timeline.push({
        at: nowIso,
        type: 'status',
        status: nextStatus,
        message: options?.reason || `Status transitioned ${prevStatus} → ${nextStatus}.`,
        actor_id: actor.id,
        actor_role: actor.role,
      });

      this.logEvent('status', `Order ${order.id}: ${prevStatus} → ${nextStatus}.`, order.id, order.assigned_rider_id ?? undefined);

      realtimeHub.emitOrderEvent(order.id, 'status', {
        order_id: order.id,
        status: order.status,
        prev_status: prevStatus,
        assigned_rider_id: order.assigned_rider_id,
        eta: order.eta,
        updated_at: order.updated_at,
      });
      if (order.eta) {
        realtimeHub.emitOrderEvent(order.id, 'eta', {
          order_id: order.id,
          eta: order.eta,
        });
      }

      // M4: Never dispatch synchronously inside HTTP request; enqueue to async worker!
      if (nextStatus === 'READY' && !order.assigned_rider_id) {
        this.onEnqueueReady?.(order.id, 'ORDER_READY', 50);
      }

      this.onOpsDirty?.();
      return order;
    });
  }

  async processPaymentWebhook(input: {
    event_id: string;
    type: string;
    order_id: string;
    amount: number;
    signature_preview: string;
    source: 'external' | 'simulator';
  }): Promise<{ duplicate: boolean; order: Order | null; outcome: WebhookAuditRecord['outcome']; http_status: number; message: string }> {
    return this.mutex.runExclusive(`webhook:${input.event_id}`, async () => {
      if (this.processedWebhookEventIds.has(input.event_id)) {
        const msg = `Duplicate webhook event '${input.event_id}' ignored idempotently.`;
        this.recordWebhookAudit({
          event_id: input.event_id,
          order_id: input.order_id,
          type: input.type,
          outcome: 'duplicate',
          http_status: 200,
          message: msg,
          signature_preview: input.signature_preview,
          source: input.source,
        });
        return {
          duplicate: true,
          order: this.orders.get(input.order_id) ?? null,
          outcome: 'duplicate',
          http_status: 200,
          message: msg,
        };
      }

      const order = this.orders.get(input.order_id);
      if (!order) {
        const msg = `Order '${input.order_id}' not found for payment webhook.`;
        this.recordWebhookAudit({
          event_id: input.event_id,
          order_id: input.order_id,
          type: input.type,
          outcome: 'order_not_found',
          http_status: 404,
          message: msg,
          signature_preview: input.signature_preview,
          source: input.source,
        });
        return {
          duplicate: false,
          order: null,
          outcome: 'order_not_found',
          http_status: 404,
          message: msg,
        };
      }

      this.processedWebhookEventIds.add(input.event_id);

      if (input.type === 'payment.succeeded') {
        const nowIso = new Date().toISOString();
        order.payment_status = 'PAID';
        order.updated_at = nowIso;
        order.timeline.push({
          at: nowIso,
          type: 'payment',
          message: `Payment succeeded webhook verified (${input.event_id}, amount: ₹${input.amount}).`,
          actor_role: 'system',
        });

        if (order.status === 'PLACED') {
          await this.transitionOrderStatus(
            order.id,
            'ACCEPTED',
            { id: 'payment_webhook', role: 'admin' },
            { reason: `Accepted automatically after verified payment webhook ${input.event_id}.` }
          );
        } else {
          realtimeHub.emitOrderEvent(order.id, 'status', {
            order_id: order.id,
            status: order.status,
            payment_status: order.payment_status,
            eta: order.eta,
            updated_at: order.updated_at,
          });
        }

        const msg = `Signature verified. Payment recorded for ${order.id}; status is now ${order.status}.`;
        this.recordWebhookAudit({
          event_id: input.event_id,
          order_id: order.id,
          type: input.type,
          outcome: 'accepted',
          http_status: 200,
          message: msg,
          signature_preview: input.signature_preview,
          source: input.source,
        });
        this.logEvent('webhook', `Payment webhook verified for ${order.id} (${input.event_id}).`, order.id);
        return { duplicate: false, order, outcome: 'accepted', http_status: 200, message: msg };
      }

      if (input.type === 'payment.failed') {
        order.payment_status = 'FAILED';
        order.updated_at = new Date().toISOString();
        order.timeline.push({
          at: order.updated_at,
          type: 'payment',
          message: `Payment failed webhook (${input.event_id}). Order stays PLACED.`,
          actor_role: 'system',
        });
        const msg = `Payment failure recorded for ${order.id}. Order remains PLACED.`;
        this.recordWebhookAudit({
          event_id: input.event_id,
          order_id: order.id,
          type: input.type,
          outcome: 'accepted',
          http_status: 200,
          message: msg,
          signature_preview: input.signature_preview,
          source: input.source,
        });
        return { duplicate: false, order, outcome: 'accepted', http_status: 200, message: msg };
      }

      const msg = `Acknowledged webhook event type '${input.type}'.`;
      this.recordWebhookAudit({
        event_id: input.event_id,
        order_id: order.id,
        type: input.type,
        outcome: 'accepted',
        http_status: 200,
        message: msg,
        signature_preview: input.signature_preview,
        source: input.source,
      });
      return { duplicate: false, order, outcome: 'accepted', http_status: 200, message: msg };
    });
  }

  recordWebhookAudit(record: Omit<WebhookAuditRecord, 'id' | 'received_at'>) {
    this.webhookAuditLog.unshift({
      ...record,
      id: shortId('wh'),
      received_at: new Date().toISOString(),
    });
    if (this.webhookAuditLog.length > 100) {
      this.webhookAuditLog.length = 100;
    }
    this.onOpsDirty?.();
  }

  updateRiderLocation(riderId: string, lat: number, lng: number, headingDeg?: number, speedKmh?: number): Rider {
    let rider = this.riders.get(riderId);
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    if (!rider) {
      rider = {
        id: riderId,
        name: `Rider ${riderId.slice(-4)}`,
        vehicle: 'EV Scooter',
        lat,
        lng,
        heading_deg: headingDeg ?? 0,
        speed_kmh: speedKmh ?? 22,
        capacity: 2,
        active_order_ids: [],
        status: 'available',
        last_ping_at: nowIso,
        last_ping_ms: now,
        ping_count: 1,
        completed_deliveries: 0,
        earnings: 0,
      };
      this.riders.set(riderId, rider);
    } else {
      const movedKm = haversineKm({ lat: rider.lat, lng: rider.lng }, { lat, lng });
      const elapsedHr = Math.max(0.0005, (now - rider.last_ping_ms) / 3_600_000);
      const inferredSpeed = movedKm > 0.002 ? Math.min(55, Math.max(10, movedKm / elapsedHr)) : rider.speed_kmh || 22;
      rider.lat = lat;
      rider.lng = lng;
      rider.heading_deg = headingDeg ?? rider.heading_deg;
      rider.speed_kmh = speedKmh ?? Number(inferredSpeed.toFixed(1));
      rider.last_ping_at = nowIso;
      rider.last_ping_ms = now;
      rider.ping_count += 1;
      rider.status = rider.active_order_ids.length > 0 ? 'busy' : 'available';
    }

    // O(1) GeoIndex update
    this.geo.geoAdd(rider.id, rider.lat, rider.lng, now);

    // Emit live location & updated ETA to every active order carried by this rider
    const surgeMult = this.getSurgeInfo().multiplier;
    for (const orderId of rider.active_order_ids) {
      const order = this.orders.get(orderId);
      if (!order) continue;
      order.eta = calculateEta(order, rider, surgeMult);
      order.updated_at = nowIso;
      realtimeHub.emitOrderEvent(order.id, 'location', {
        order_id: order.id,
        rider_id: rider.id,
        lat: rider.lat,
        lng: rider.lng,
        heading_deg: rider.heading_deg,
        speed_kmh: rider.speed_kmh,
        eta: order.eta,
        updated_at: nowIso,
      });
      realtimeHub.emitOrderEvent(order.id, 'eta', {
        order_id: order.id,
        eta: order.eta,
      });
    }

    return rider;
  }

  hasPendingOfferForOrder(orderId: string, nowMs = Date.now()): DispatchOffer | null {
    for (const offer of this.offers.values()) {
      if (offer.order_id === orderId && offer.status === 'PENDING' && offer.expires_at_ms > nowMs) {
        return offer;
      }
    }
    return null;
  }

  getPendingOffersForRider(riderId: string, nowMs = Date.now()): DispatchOffer[] {
    const list: DispatchOffer[] = [];
    for (const offer of this.offers.values()) {
      if (offer.rider_id === riderId && offer.status === 'PENDING' && offer.expires_at_ms > nowMs) {
        list.push(offer);
      }
    }
    list.sort((a, b) => a.expires_at_ms - b.expires_at_ms);
    return list;
  }

  /**
   * Finds the best eligible rider near pickup:
   * - Online (pinged within 60s)
   * - Has remaining capacity (active_order_ids.length < capacity)
   * - Not already attempted in current wave (unless all exhausted)
   * - Bonus: Supports route batching when rider has 1 active order going along a compatible vector!
   */
  findBestRiderForOrder(order: Order): { rider: Rider; distanceKm: number; detourKm: number; batchedWithOrderId: string | null; radiusKm: number } | null {
    const nowMs = Date.now();
    const excludeSet = new Set(order.attempted_rider_ids);

    for (const radiusKm of CONFIG.dispatchRadiiKm) {
      const candidates = this.geo.geoSearch(order.pickup, radiusKm, CONFIG.riderOfflineAfterMs, nowMs);
      let best: {
        rider: Rider;
        score: number;
        distanceKm: number;
        detourKm: number;
        batchedWithOrderId: string | null;
      } | null = null;

      for (const c of candidates) {
        const rider = this.riders.get(c.id);
        if (!rider || rider.status === 'offline') continue;
        if (rider.active_order_ids.length >= rider.capacity) continue;
        if (excludeSet.has(rider.id)) continue;

        // Prevent overwhelming a rider with multiple simultaneous pending offers
        const existingPending = this.getPendingOffersForRider(rider.id, nowMs);
        if (existingPending.length >= Math.max(1, rider.capacity - rider.active_order_ids.length)) {
          continue;
        }

        let detourKm = 0;
        let batchedWithOrderId: string | null = null;

        if (rider.active_order_ids.length > 0) {
          // Route batching scoring: compare detour distance to first active order
          const firstOrder = this.orders.get(rider.active_order_ids[0]);
          if (firstOrder) {
            const dPickup = haversineKm(firstOrder.pickup, order.pickup);
            const dDropoff = haversineKm(firstOrder.dropoff, order.dropoff);
            detourKm = dPickup + dDropoff * 0.6;
            if (detourKm > CONFIG.batchDetourThresholdKm) {
              continue; // incompatible route detour
            }
            batchedWithOrderId = firstOrder.id;
          }
        }

        // Idle riders get slight preference unless batching is extraordinarily close
        const score = c.distance_km + (batchedWithOrderId ? detourKm * 0.85 + 0.35 : 0);
        if (!best || score < best.score) {
          best = {
            rider,
            score,
            distanceKm: Number(c.distance_km.toFixed(2)),
            detourKm: Number(detourKm.toFixed(2)),
            batchedWithOrderId,
          };
        }
      }

      if (best) {
        return {
          rider: best.rider,
          distanceKm: best.distanceKm,
          detourKm: best.detourKm,
          batchedWithOrderId: best.batchedWithOrderId,
          radiusKm,
        };
      }
    }

    return null;
  }

  /**
   * Atomic dual-lock offer acceptance guaranteeing:
   * 1. Zero double assignment (one order -> at most one rider)
   * 2. Zero capacity overflow (active_order_ids.length <= rider.capacity)
   * 3. Late acceptances strictly rejected with 409 OFFER_EXPIRED
   */
  async acceptOffer(riderId: string, offerId: string): Promise<{ order: Order; offer: DispatchOffer; rider: Rider }> {
    const offerSnapshot = this.offers.get(offerId);
    if (!offerSnapshot) {
      throw new AppError(404, 'OFFER_NOT_FOUND', `Offer '${offerId}' not found.`);
    }
    if (offerSnapshot.rider_id !== riderId) {
      throw new AppError(403, 'OFFER_WRONG_RIDER', `Offer '${offerId}' does not belong to rider '${riderId}'.`);
    }

    // Lock in deterministic order (order first, then rider) to prevent deadlocks
    return this.mutex.runExclusive(`order:${offerSnapshot.order_id}`, () =>
      this.mutex.runExclusive(`rider:${riderId}`, () => {
        const offer = this.offers.get(offerId)!;
        const order = this.orders.get(offer.order_id);
        const rider = this.riders.get(riderId);
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();

        if (!order) {
          throw new AppError(404, 'ORDER_NOT_FOUND', `Order '${offer.order_id}' no longer exists.`);
        }
        if (!rider) {
          throw new AppError(404, 'RIDER_NOT_FOUND', `Rider '${riderId}' not found.`);
        }

        // Check expiry first
        if (offer.status === 'EXPIRED' || (offer.status === 'PENDING' && nowMs > offer.expires_at_ms)) {
          offer.status = 'EXPIRED';
          offer.responded_at = nowIso;
          this.metrics.late_accept_rejections += 1;
          throw new AppError(
            409,
            'OFFER_EXPIRED',
            `Offer '${offerId}' expired at ${offer.expires_at}. Late acceptance rejected.`
          );
        }

        if (offer.status !== 'PENDING') {
          this.metrics.double_assignment_prevented += 1;
          throw new AppError(
            409,
            'OFFER_NO_LONGER_AVAILABLE',
            `Offer '${offerId}' cannot be accepted (current status: ${offer.status}).`
          );
        }

        if (order.assigned_rider_id !== null) {
          offer.status = 'SUPERSEDED';
          offer.responded_at = nowIso;
          this.metrics.double_assignment_prevented += 1;
          throw new AppError(
            409,
            'ORDER_ALREADY_ASSIGNED',
            `Order '${order.id}' is already assigned to another rider.`
          );
        }

        if (order.status !== 'READY') {
          offer.status = 'SUPERSEDED';
          offer.responded_at = nowIso;
          throw new AppError(
            409,
            'ORDER_NOT_READY',
            `Order '${order.id}' is in status '${order.status}' and cannot be assigned.`
          );
        }

        if (rider.active_order_ids.length >= rider.capacity) {
          this.metrics.capacity_rejections += 1;
          throw new AppError(
            409,
            'RIDER_AT_CAPACITY',
            `Rider '${rider.id}' is at capacity (${rider.active_order_ids.length}/${rider.capacity}).`
          );
        }

        // Commit atomic assignment
        offer.status = 'ACCEPTED';
        offer.responded_at = nowIso;
        order.assigned_rider_id = rider.id;
        order.updated_at = nowIso;
        rider.active_order_ids.push(order.id);
        rider.status = 'busy';

        // Bonus batching metadata
        if (offer.batched_with_order_id) {
          const sibling = this.orders.get(offer.batched_with_order_id);
          const groupId = sibling?.batch_group_id ?? shortId('batch');
          order.batch_group_id = groupId;
          if (sibling) {
            sibling.batch_group_id = groupId;
          }
          this.metrics.batched_assignments += 1;
          this.logEvent('batch', `Batched ${order.id} with ${offer.batched_with_order_id} on ${rider.name} (detour ${offer.detour_km}km).`, order.id, rider.id);
        }

        // Supersede all other pending offers for this order
        for (const other of this.offers.values()) {
          if (other.order_id === order.id && other.offer_id !== offer.offer_id && other.status === 'PENDING') {
            other.status = 'SUPERSEDED';
            other.responded_at = nowIso;
          }
        }

        order.eta = calculateEta(order, rider, this.getSurgeInfo().multiplier);
        order.timeline.push({
          at: nowIso,
          type: offer.batched_with_order_id ? 'batch' : 'offer',
          message: offer.batched_with_order_id
            ? `Offer accepted by ${rider.name} (batched route with ${offer.batched_with_order_id}, detour ${offer.detour_km} km).`
            : `Offer ${offer.offer_id} accepted by ${rider.name} (${offer.distance_km} km away).`,
          actor_id: rider.id,
          actor_role: 'rider',
        });

        this.metrics.offers_accepted += 1;
        this.logEvent('accept', `${rider.name} accepted ${order.id} (${rider.active_order_ids.length}/${rider.capacity} load).`, order.id, rider.id);

        realtimeHub.emitOrderEvent(order.id, 'offer', {
          order_id: order.id,
          offer_id: offer.offer_id,
          status: 'ACCEPTED',
          rider_id: rider.id,
          rider_name: rider.name,
          eta: order.eta,
        });
        realtimeHub.emitOrderEvent(order.id, 'eta', {
          order_id: order.id,
          eta: order.eta,
        });

        this.onOpsDirty?.();
        return { order, offer, rider };
      })
    );
  }

  async declineOffer(riderId: string, offerId: string): Promise<DispatchOffer> {
    const snap = this.offers.get(offerId);
    if (!snap) {
      throw new AppError(404, 'OFFER_NOT_FOUND', `Offer '${offerId}' not found.`);
    }
    if (snap.rider_id !== riderId) {
      throw new AppError(403, 'OFFER_WRONG_RIDER', `Offer '${offerId}' does not belong to rider '${riderId}'.`);
    }

    return this.mutex.runExclusive(`order:${snap.order_id}`, () => {
      const offer = this.offers.get(offerId)!;
      if (offer.status !== 'PENDING') {
        throw new AppError(409, 'OFFER_NOT_PENDING', `Offer '${offerId}' is already '${offer.status}'.`);
      }
      offer.status = 'DECLINED';
      offer.responded_at = new Date().toISOString();
      this.metrics.offers_declined += 1;
      const order = this.orders.get(offer.order_id);
      if (order) {
        order.timeline.push({
          at: offer.responded_at,
          type: 'offer',
          message: `Offer ${offer.offer_id} declined by rider ${riderId}. Re-queueing for next nearest rider.`,
          actor_id: riderId,
          actor_role: 'rider',
        });
        this.logEvent('decline', `Offer declined for ${order.id} by ${riderId}; retrying.`, order.id, riderId);
        if (order.status === 'READY' && !order.assigned_rider_id) {
          this.onEnqueueReady?.(order.id, 'OFFER_DECLINED', 50);
        }
      }
      return offer;
    });
  }

  async createOfferAtomic(
    orderId: string,
    riderId: string,
    distanceKm: number,
    detourKm: number,
    batchedWithOrderId: string | null,
    radiusKm: number
  ): Promise<DispatchOffer | null> {
    return this.mutex.runExclusive(`order:${orderId}`, () => {
      const order = this.orders.get(orderId);
      const rider = this.riders.get(riderId);
      if (!order || !rider) return null;
      if (order.status !== 'READY' || order.assigned_rider_id !== null) return null;
      if (this.hasPendingOfferForOrder(orderId)) return null;

      const nowMs = Date.now();
      const offer: DispatchOffer = {
        offer_id: shortId('ofr'),
        order_id: orderId,
        rider_id: riderId,
        status: 'PENDING',
        distance_km: distanceKm,
        detour_km: detourKm,
        batched_with_order_id: batchedWithOrderId,
        attempt_number: order.dispatch_attempts + 1,
        surge_multiplier: this.getSurgeInfo().multiplier,
        radius_km: radiusKm,
        created_at: new Date(nowMs).toISOString(),
        expires_at: new Date(nowMs + CONFIG.offerTtlMs).toISOString(),
        expires_at_ms: nowMs + CONFIG.offerTtlMs,
        responded_at: null,
      };
      this.offers.set(offer.offer_id, offer);
      order.dispatch_attempts += 1;
      if (!order.attempted_rider_ids.includes(riderId)) {
        order.attempted_rider_ids.push(riderId);
      }
      order.timeline.push({
        at: offer.created_at,
        type: 'offer',
        message: batchedWithOrderId
          ? `Batched offer ${offer.offer_id} sent to ${rider.name} (${distanceKm}km away, detour ${detourKm}km). Expires in ${Math.round(CONFIG.offerTtlMs / 1000)}s.`
          : `Offer ${offer.offer_id} sent to ${rider.name} (${distanceKm}km away, radius ${radiusKm}km). Expires in ${Math.round(CONFIG.offerTtlMs / 1000)}s.`,
        actor_role: 'system',
        actor_id: riderId,
      });
      this.metrics.offers_created += 1;
      this.logEvent('offer', `Offered ${orderId} → ${rider.name} (${distanceKm}km, TTL ${Math.round(CONFIG.offerTtlMs / 1000)}s).`, orderId, riderId);

      realtimeHub.emitOrderEvent(order.id, 'offer', {
        order_id: order.id,
        offer_id: offer.offer_id,
        status: 'PENDING',
        rider_id: rider.id,
        rider_name: rider.name,
        distance_km: offer.distance_km,
        expires_at: offer.expires_at,
      });
      this.onOpsDirty?.();
      return offer;
    });
  }

  recordDelayClassification(orderId: string, category: DelayCategory, severity: 'low' | 'medium' | 'high', summary: string) {
    const order = this.orders.get(orderId);
    if (!order) return null;
    const record = {
      category,
      severity,
      summary,
      classified_at: new Date().toISOString(),
      source: 'ai_support' as const,
    };
    order.delay_classification = record;
    order.timeline.push({
      at: record.classified_at,
      type: 'ai_delay',
      message: `Delay classified as ${category} (${severity}): ${summary}`,
      actor_role: 'system',
    });
    this.onOpsDirty?.();
    return record;
  }

  getOffersForOrder(orderId: string): DispatchOffer[] {
    return Array.from(this.offers.values())
      .filter((o) => o.order_id === orderId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  getInvariantReport(): InvariantReport {
    const assignedCounts = new Map<string, number>();
    for (const offer of this.offers.values()) {
      if (offer.status === 'ACCEPTED') {
        assignedCounts.set(offer.order_id, (assignedCounts.get(offer.order_id) ?? 0) + 1);
      }
    }
    const double_assigned_orders: string[] = [];
    for (const [oid, count] of assignedCounts.entries()) {
      if (count > 1) double_assigned_orders.push(oid);
    }

    const over_capacity_riders: string[] = [];
    for (const rider of this.riders.values()) {
      if (rider.active_order_ids.length > rider.capacity) {
        over_capacity_riders.push(rider.id);
      }
    }

    return {
      double_assigned_orders,
      over_capacity_riders,
      checked_at: new Date().toISOString(),
      ok: double_assigned_orders.length === 0 && over_capacity_riders.length === 0,
    };
  }

  createActorsBatch(input: {
    riders: number;
    restaurants: number;
    customers: number;
    near: LatLng;
    rider_capacity: number;
  }, signToken: (p: { sub: string; role: Role; name?: string }) => string) {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const jitter = () => (Math.random() - 0.5) * 0.018;

    const ridersOut: Array<{ id: string; token: string; capacity: number }> = [];
    for (let i = 0; i < input.riders; i++) {
      const id = shortId('rid');
      const lat = input.near.lat + jitter();
      const lng = input.near.lng + jitter();
      const rider: Rider = {
        id,
        name: `Eval Rider ${i + 1}`,
        vehicle: i % 2 === 0 ? 'EV Scooter' : 'Bike',
        lat,
        lng,
        heading_deg: Math.floor(Math.random() * 360),
        speed_kmh: 24,
        capacity: input.rider_capacity,
        active_order_ids: [],
        status: 'available',
        last_ping_at: nowIso,
        last_ping_ms: now,
        ping_count: 1,
        completed_deliveries: 0,
        earnings: 0,
      };
      this.riders.set(id, rider);
      this.geo.geoAdd(id, lat, lng, now);
      ridersOut.push({
        id,
        token: signToken({ sub: id, role: 'rider', name: rider.name }),
        capacity: input.rider_capacity,
      });
    }

    const restaurantsOut: Array<{ id: string; token: string }> = [];
    for (let i = 0; i < input.restaurants; i++) {
      const id = shortId('rest');
      const rest: Restaurant = {
        id,
        name: `Eval Kitchen ${i + 1}`,
        cuisine: 'Fast Casual',
        lat: input.near.lat + jitter() * 0.6,
        lng: input.near.lng + jitter() * 0.6,
        avg_prep_min: 10,
      };
      this.restaurants.set(id, rest);
      restaurantsOut.push({
        id,
        token: signToken({ sub: id, role: 'restaurant', name: rest.name }),
      });
    }

    const customersOut: Array<{ id: string; token: string }> = [];
    for (let i = 0; i < input.customers; i++) {
      const id = shortId('cust');
      const cust: Customer = {
        id,
        name: `Eval Customer ${i + 1}`,
        lat: input.near.lat + jitter(),
        lng: input.near.lng + jitter(),
      };
      this.customers.set(id, cust);
      customersOut.push({
        id,
        token: signToken({ sub: id, role: 'customer', name: cust.name }),
      });
    }

    this.logEvent('queue', `Eval hook spawned ${input.riders} riders, ${input.restaurants} restaurants, ${input.customers} customers.`);
    return { riders: ridersOut, restaurants: restaurantsOut, customers: customersOut };
  }

  getDelayBreakdown() {
    const counts = new Map<DelayCategory, number>();
    const items: Array<{ order_id: string; status: OrderStatus; category: DelayCategory; severity: string; summary: string; classified_at: string }> = [];
    for (const o of this.orders.values()) {
      if (o.delay_classification) {
        const cat = o.delay_classification.category;
        counts.set(cat, (counts.get(cat) ?? 0) + 1);
        items.push({
          order_id: o.id,
          status: o.status,
          category: cat,
          severity: o.delay_classification.severity,
          summary: o.delay_classification.summary,
          classified_at: o.delay_classification.classified_at,
        });
      }
    }
    return {
      counts: Array.from(counts.entries()).map(([category, count]) => ({ category, count })),
      classifications: items.sort((a, b) => b.classified_at.localeCompare(a.classified_at)),
    };
  }
}

export const store = new DispatchStore();
