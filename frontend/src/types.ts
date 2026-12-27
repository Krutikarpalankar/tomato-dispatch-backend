export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface OrderItem {
  name: string;
  qty: number;
  price: number;
}

export interface EtaInfo {
  pickup_eta_min: number | null;
  delivery_eta_min: number;
  total_eta_min: number;
  distance_to_pickup_km: number | null;
  distance_to_dropoff_km: number;
  estimated_arrival_iso: string;
  speed_kmh: number;
  updated_at: string;
}

export interface OrderTimelineEvent {
  at: string;
  type: string;
  status?: OrderStatus;
  message: string;
  actor_id?: string;
  actor_role?: string;
}

export interface DispatchOffer {
  offer_id: string;
  order_id: string;
  rider_id: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'SUPERSEDED';
  distance_km: number;
  detour_km: number;
  batched_with_order_id: string | null;
  attempt_number: number;
  surge_multiplier: number;
  radius_km: number;
  created_at: string;
  expires_at: string;
  expires_at_ms: number;
  responded_at: string | null;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine: string;
  lat: number;
  lng: number;
  avg_prep_min: number;
}

export interface Customer {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface Rider {
  id: string;
  name: string;
  vehicle: string;
  lat: number;
  lng: number;
  heading_deg: number;
  speed_kmh: number;
  capacity: number;
  active_order_ids: string[];
  status: 'available' | 'busy' | 'offline';
  last_ping_at: string;
  last_ping_ms: number;
  ping_count: number;
  completed_deliveries: number;
  earnings: number;
}

export interface OrderRecord {
  id: string;
  customer_id: string;
  restaurant_id: string;
  assigned_rider_id: string | null;
  status: OrderStatus;
  payment_status: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  items: OrderItem[];
  subtotal: number;
  surge_multiplier: number;
  delivery_fee: number;
  total: number;
  pickup: LatLng;
  dropoff: LatLng;
  idempotency_key: string;
  batch_group_id: string | null;
  created_at: string;
  updated_at: string;
  promised_at: string;
  dispatch_attempts: number;
  eta: EtaInfo | null;
  delay_classification: {
    category: string;
    severity: 'low' | 'medium' | 'high';
    summary: string;
    classified_at: string;
  } | null;
  timeline: OrderTimelineEvent[];
  restaurant?: Restaurant | null;
  customer?: Customer | null;
  rider?: {
    id: string;
    name: string;
    vehicle: string;
    lat: number;
    lng: number;
    speed_kmh: number;
    status: string;
    capacity: number;
    active_orders: number;
    last_ping_at: string;
  } | null;
  offers?: DispatchOffer[];
}

export interface QueueJob {
  id: string;
  order_id: string;
  reason: string;
  attempt: number;
  max_attempts: number;
  priority: number;
  run_at_ms: number;
  created_at: string;
  state: 'queued' | 'processing' | 'done' | 'dlq';
  last_error?: string;
}

export interface WebhookAuditRecord {
  id: string;
  event_id: string | null;
  order_id: string | null;
  type: string | null;
  outcome: string;
  http_status: number;
  message: string;
  received_at: string;
  signature_preview: string;
  source: 'external' | 'simulator';
}

export interface DispatchEventLog {
  id: string;
  at: string;
  kind: string;
  message: string;
  order_id?: string;
  rider_id?: string;
}

export interface OpsOverview {
  orders: OrderRecord[];
  riders: Rider[];
  restaurants: Restaurant[];
  customers: Customer[];
  pending_offers: DispatchOffer[];
  queue: {
    metrics: {
      queued: number;
      processing: number;
      completed: number;
      dlq: number;
      total_enqueued: number;
      total_retries: number;
      offers_created: number;
      offers_accepted: number;
      offers_expired: number;
      offers_declined: number;
      batched_assignments: number;
      double_assignment_prevented: number;
      capacity_rejections: number;
      late_accept_rejections: number;
      worker_running: boolean;
    };
    active_jobs: QueueJob[];
    dlq: QueueJob[];
  };
  geo: {
    indexed_members: number;
    active_cells: number;
    cell_size_km: number;
    total_writes: number;
    total_queries: number;
  };
  surge: {
    multiplier: number;
    demand_count: number;
    supply_count: number;
    ratio: number;
    level: 'normal' | 'moderate' | 'high' | 'peak';
    updated_at: string;
  };
  invariants: {
    double_assigned_orders: string[];
    over_capacity_riders: string[];
    checked_at: string;
    ok: boolean;
  };
  realtime: {
    order_subscribers: number;
    ops_subscribers: number;
    tracked_orders: number;
  };
  simulator: {
    running: boolean;
    started_at: string | null;
    orders_spawned: number;
    pings_sent: number;
    auto_accept_rate: number;
    mode: 'normal' | 'surge';
  };
  webhooks: WebhookAuditRecord[];
  events: DispatchEventLog[];
  delays: {
    counts: Array<{ category: string; count: number }>;
    classifications: Array<{
      order_id: string;
      status: OrderStatus;
      category: string;
      severity: string;
      summary: string;
      classified_at: string;
    }>;
  };
  avg_eta_min: number;
  config: {
    offer_ttl_ms: number;
    rider_offline_after_ms: number;
    eval_hooks_enabled: boolean;
    webhook_secret_configured: boolean;
    ai_key_configured: boolean;
    database_mode: string;
    redis_mode: string;
  };
}

export function formatMoney(n: number): string {
  return `₹${n.toFixed(0)}`;
}

export function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function statusTextColor(status: OrderStatus): string {
  switch (status) {
    case 'DELIVERED':
      return 'text-emerald-700';
    case 'PICKED_UP':
      return 'text-sky-700';
    case 'READY':
      return 'text-red-700';
    case 'ACCEPTED':
      return 'text-amber-700';
    case 'CANCELLED':
      return 'text-slate-500';
    default:
      return 'text-slate-700';
  }
}
