import crypto from 'crypto';
import { CONFIG } from './config.ts';
import { haversineKm } from './geo.ts';
import { store } from './store.ts';
import type { Order } from './types.ts';

interface SimState {
  running: boolean;
  started_at: string | null;
  orders_spawned: number;
  pings_sent: number;
  auto_accept_rate: number;
  mode: 'normal' | 'surge';
}

class LiveFleetSimulator {
  private moveTimer: NodeJS.Timeout | null = null;
  private orderTimer: NodeJS.Timeout | null = null;
  private acceptTimer: NodeJS.Timeout | null = null;
  private state: SimState = {
    running: false,
    started_at: null,
    orders_spawned: 0,
    pings_sent: 0,
    auto_accept_rate: 0.82,
    mode: 'normal',
  };

  start(mode: 'normal' | 'surge' = 'normal') {
    if (this.state.running) {
      this.state.mode = mode;
      return this.getStatus();
    }

    this.state = {
      running: true,
      started_at: new Date().toISOString(),
      orders_spawned: 0,
      pings_sent: 0,
      auto_accept_rate: 0.82,
      mode,
    };

    // Ensure enough riders for lively movement
    if (store.riders.size < 14) {
      const needed = 14 - store.riders.size;
      const now = Date.now();
      for (let i = 0; i < needed; i++) {
        const id = `rid_sim_${crypto.randomBytes(2).toString('hex')}`;
        const lat = CONFIG.cityCenter.lat + (Math.random() - 0.5) * 0.05;
        const lng = CONFIG.cityCenter.lng + (Math.random() - 0.5) * 0.05;
        store.riders.set(id, {
          id,
          name: `Fleet Rider ${store.riders.size + 1}`,
          vehicle: i % 2 === 0 ? 'EV Scooter' : 'Bike',
          lat,
          lng,
          heading_deg: Math.floor(Math.random() * 360),
          speed_kmh: 22 + Math.floor(Math.random() * 8),
          capacity: 2,
          active_order_ids: [],
          status: 'available',
          last_ping_at: new Date(now).toISOString(),
          last_ping_ms: now,
          ping_count: 1,
          completed_deliveries: Math.floor(Math.random() * 8),
          earnings: 350,
        });
        store.geo.geoAdd(id, lat, lng, now);
      }
    }

    // Move riders & send GPS pings every 1.5s
    this.moveTimer = setInterval(() => this.tickRiders(), 1500);

    // Riders accept/decline pending offers realistically (leaving occasional timeouts for retry demo)
    this.acceptTimer = setInterval(() => void this.tickOffers(), 1800);

    // Spawn new orders periodically
    this.orderTimer = setInterval(() => void this.tickOrders(), mode === 'surge' ? 2500 : 4800);

    store.logEvent('status', `Live fleet simulator started (${mode} traffic mode).`);
    return this.getStatus();
  }

  stop() {
    if (!this.state.running) return this.getStatus();
    if (this.moveTimer) clearInterval(this.moveTimer);
    if (this.orderTimer) clearInterval(this.orderTimer);
    if (this.acceptTimer) clearInterval(this.acceptTimer);
    this.moveTimer = null;
    this.orderTimer = null;
    this.acceptTimer = null;
    this.state.running = false;
    store.logEvent('status', 'Live fleet simulator stopped.');
    return this.getStatus();
  }

  getStatus() {
    return { ...this.state };
  }

  private moveToward(lat: number, lng: number, targetLat: number, targetLng: number, stepDeg = 0.0016) {
    const dLat = targetLat - lat;
    const dLng = targetLng - lng;
    const dist = Math.hypot(dLat, dLng);
    if (dist <= stepDeg) {
      return { lat: targetLat, lng: targetLng, arrived: true, heading: (Math.atan2(dLng, dLat) * 180) / Math.PI };
    }
    return {
      lat: lat + (dLat / dist) * stepDeg,
      lng: lng + (dLng / dist) * stepDeg,
      arrived: false,
      heading: ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360,
    };
  }

  private tickRiders() {
    for (const rider of store.riders.values()) {
      // Keep one seeded stale rider silent to demonstrate 60s offline detection
      if (rider.id === 'rid_ravi') continue;

      if (rider.active_order_ids.length > 0) {
        const activeOrder = store.orders.get(rider.active_order_ids[0]);
        if (!activeOrder) continue;
        const target = activeOrder.status === 'PICKED_UP' ? activeOrder.dropoff : activeOrder.pickup;
        const step = this.moveToward(rider.lat, rider.lng, target.lat, target.lng, 0.0021);
        store.updateRiderLocation(rider.id, step.lat, step.lng, Math.round(step.heading), 24 + Math.random() * 8);
        this.state.pings_sent += 1;

        if (step.arrived || haversineKm({ lat: step.lat, lng: step.lng }, target) < 0.08) {
          if (activeOrder.status === 'READY') {
            void store.transitionOrderStatus(activeOrder.id, 'PICKED_UP', { id: rider.id, role: 'rider' }, {
              reason: `${rider.name} arrived at restaurant and picked up order.`,
            });
          } else if (activeOrder.status === 'PICKED_UP') {
            void store.transitionOrderStatus(activeOrder.id, 'DELIVERED', { id: rider.id, role: 'rider' }, {
              reason: `${rider.name} completed delivery to customer.`,
            });
          }
        }
      } else {
        // Gentle patrol drift around city center
        const driftLat = rider.lat + (Math.random() - 0.5) * 0.0012;
        const driftLng = rider.lng + (Math.random() - 0.5) * 0.0012;
        const clampedLat = Math.max(12.905, Math.min(12.992, driftLat));
        const clampedLng = Math.max(77.585, Math.min(77.658, driftLng));
        store.updateRiderLocation(rider.id, clampedLat, clampedLng, Math.floor(Math.random() * 360), 14 + Math.random() * 6);
        this.state.pings_sent += 1;
      }
    }
  }

  private async tickOffers() {
    const nowMs = Date.now();
    for (const offer of Array.from(store.offers.values())) {
      if (offer.status !== 'PENDING') continue;
      const ageMs = nowMs - new Date(offer.created_at).getTime();
      if (ageMs < 1500) continue; // realistic human response time

      const roll = Math.random();
      if (roll < this.state.auto_accept_rate) {
        try {
          await store.acceptOffer(offer.rider_id, offer.offer_id);
        } catch {
          // Conflict/expiry handled cleanly by atomic store
        }
      } else if (roll < 0.94) {
        try {
          await store.declineOffer(offer.rider_id, offer.offer_id);
        } catch {
          // Ignore race
        }
      }
      // Remaining ~6% stay silent so automatic 30s offer expiry & retry kicks in
    }
  }

  private async tickOrders() {
    const activeOrders = Array.from(store.orders.values()).filter(
      (o: Order) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
    );
    const maxActive = this.state.mode === 'surge' ? 28 : 14;
    if (activeOrders.length >= maxActive) {
      // Advance existing ACCEPTED orders to READY
      for (const o of activeOrders) {
        if (o.status === 'ACCEPTED' && Math.random() < 0.5) {
          await store.transitionOrderStatus(o.id, 'READY', { id: o.restaurant_id, role: 'restaurant' }, {
            reason: 'Kitchen finished prep — queued for async dispatch.',
          });
        }
      }
      return;
    }

    const rests = Array.from(store.restaurants.values());
    const custs = Array.from(store.customers.values());
    if (rests.length === 0 || custs.length === 0) return;

    const rest = rests[Math.floor(Math.random() * rests.length)];
    const cust = custs[Math.floor(Math.random() * custs.length)];
    const dropoff = {
      lat: Math.max(12.908, Math.min(12.988, cust.lat + (Math.random() - 0.5) * 0.018)),
      lng: Math.max(77.588, Math.min(77.652, cust.lng + (Math.random() - 0.5) * 0.018)),
    };
    const menus = [
      { name: 'Smoked Chicken Burger', qty: 1, price: 320 },
      { name: 'Ghee Roast Masala Dosa', qty: 2, price: 155 },
      { name: 'Neapolitan Margherita', qty: 1, price: 540 },
      { name: 'Paneer Tikka Bowl', qty: 1, price: 290 },
    ];
    const item = menus[Math.floor(Math.random() * menus.length)];

    const { order } = await store.createOrder({
      customer_id: cust.id,
      restaurant_id: rest.id,
      items: [item],
      dropoff,
      idempotency_key: `sim_${crypto.randomBytes(6).toString('hex')}`,
    });
    this.state.orders_spawned += 1;

    // Simulate payment webhook after 0.6s and kitchen READY after 2.2s
    setTimeout(() => {
      void store.processPaymentWebhook({
        event_id: `evt_sim_${crypto.randomBytes(4).toString('hex')}`,
        type: 'payment.succeeded',
        order_id: order.id,
        amount: order.total,
        signature_preview: 'sim_hmac_ok...',
        source: 'simulator',
      });
    }, 600);

    setTimeout(() => {
      const current = store.orders.get(order.id);
      if (current && current.status === 'ACCEPTED') {
        void store.transitionOrderStatus(order.id, 'READY', { id: rest.id, role: 'restaurant' }, {
          reason: 'Order ready for pickup — dispatched asynchronously.',
        });
      }
    }, 2400);
  }
}

export const fleetSimulator = new LiveFleetSimulator();
