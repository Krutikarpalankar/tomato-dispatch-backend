export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export type OfferStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'SUPERSEDED';

export type RiderStatus = 'available' | 'busy' | 'offline';

export type DelayCategory =
  | 'ON_TIME'
  | 'PAYMENT_PENDING'
  | 'KITCHEN_DELAY'
  | 'NO_RIDER_AVAILABLE'
  | 'OFFER_EXPIRY_CHURN'
  | 'RIDER_OFFLINE'
  | 'TRAFFIC_OR_ROUTE'
  | 'UNKNOWN';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface OrderItem {
  name: string;
  qty: number;
  price: number;
}

export interface OrderTimelineEvent {
  at: string;
  type: 'status' | 'payment' | 'dispatch' | 'offer' | 'rider' | 'ai_delay' | 'batch';
  status?: OrderStatus;
  message: string;
  actor_id?: string;
  actor_role?: Role | 'system';
  meta?: Record<string, unknown>;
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

export interface DelayClassification {
  category: DelayCategory;
  severity: 'low' | 'medium' | 'high';
  summary: string;
  classified_at: string;
  source: 'ai_support';
}

export interface Order {
  id: string;
  customer_id: string;
  restaurant_id: string;
  assigned_rider_id: string | null;
  status: OrderStatus;
  payment_status: PaymentStatus;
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
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  promised_at: string;
  dispatch_attempts: number;
  attempted_rider_ids: string[];
  eta: EtaInfo | null;
  delay_classification: DelayClassification | null;
  timeline: OrderTimelineEvent[];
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
  status: RiderStatus;
  last_ping_at: string;
  last_ping_ms: number;
  ping_count: number;
  completed_deliveries: number;
  earnings: number;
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

export interface DispatchOffer {
  offer_id: string;
  order_id: string;
  rider_id: string;
  status: OfferStatus;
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

export interface QueueJob {
  id: string;
  order_id: string;
  reason: 'ORDER_READY' | 'OFFER_EXPIRED' | 'OFFER_DECLINED' | 'RETRY_BACKOFF' | 'MANUAL_REQUEUE';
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
  outcome: 'accepted' | 'duplicate' | 'invalid_signature' | 'expired_timestamp' | 'invalid_payload' | 'order_not_found';
  http_status: number;
  message: string;
  received_at: string;
  signature_preview: string;
  source: 'external' | 'simulator';
}

export interface DispatchEventLog {
  id: string;
  at: string;
  kind: 'queue' | 'offer' | 'accept' | 'decline' | 'expire' | 'batch' | 'offline' | 'webhook' | 'status' | 'invariant';
  message: string;
  order_id?: string;
  rider_id?: string;
}

export interface AuthClaims {
  sub: string;
  role: Role;
  name?: string;
  iat: number;
  exp: number;
}

export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const LEGAL_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export interface QueueMetrics {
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
}

export interface SurgeInfo {
  multiplier: number;
  demand_count: number;
  supply_count: number;
  ratio: number;
  level: 'normal' | 'moderate' | 'high' | 'peak';
  updated_at: string;
}

export interface InvariantReport {
  double_assigned_orders: string[];
  over_capacity_riders: string[];
  checked_at: string;
  ok: boolean;
}
