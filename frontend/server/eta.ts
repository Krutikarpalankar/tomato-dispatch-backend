import { haversineKm } from './geo.ts';
import type { EtaInfo, Order, Rider } from './types.ts';

// Urban road network tortuosity multiplier over straight-line Haversine distance
const ROAD_FACTOR = 1.32;
const BASE_CITY_SPEED_KMH = 22;
const PREP_DEFAULT_MIN = 8;
const PICKUP_HANDOVER_MIN = 1.5;

export function calculateEta(order: Order, rider: Rider | null, surgeMultiplier = 1.0): EtaInfo {
  const now = Date.now();
  const trafficFactor = Math.min(1.45, 1 + (surgeMultiplier - 1) * 0.35);
  const riderSpeed = rider && rider.speed_kmh >= 8 ? rider.speed_kmh : BASE_CITY_SPEED_KMH;
  const effectiveSpeedKmh = Math.max(10, riderSpeed / trafficFactor);

  const dropoffKmDirect = haversineKm(order.pickup, order.dropoff) * ROAD_FACTOR;

  let pickupKm: number | null = null;
  let pickupEtaMin: number | null = null;
  let deliveryKm = dropoffKmDirect;
  let deliveryEtaMin = 0;

  if (order.status === 'DELIVERED') {
    return {
      pickup_eta_min: 0,
      delivery_eta_min: 0,
      total_eta_min: 0,
      distance_to_pickup_km: 0,
      distance_to_dropoff_km: 0,
      estimated_arrival_iso: order.delivered_at || new Date(now).toISOString(),
      speed_kmh: Number(effectiveSpeedKmh.toFixed(1)),
      updated_at: new Date(now).toISOString(),
    };
  }

  if (order.status === 'PICKED_UP' && rider) {
    deliveryKm = haversineKm({ lat: rider.lat, lng: rider.lng }, order.dropoff) * ROAD_FACTOR;
    deliveryEtaMin = Math.max(1, (deliveryKm / effectiveSpeedKmh) * 60 + 0.5);
    pickupKm = 0;
    pickupEtaMin = 0;
  } else if (rider) {
    pickupKm = haversineKm({ lat: rider.lat, lng: rider.lng }, order.pickup) * ROAD_FACTOR;
    pickupEtaMin = Math.max(1, (pickupKm / effectiveSpeedKmh) * 60);
    const prepRemaining = order.status === 'READY' ? 0.5 : order.status === 'ACCEPTED' ? PREP_DEFAULT_MIN * 0.6 : PREP_DEFAULT_MIN;
    const waitAtStore = Math.max(pickupEtaMin, prepRemaining);
    deliveryEtaMin = waitAtStore + PICKUP_HANDOVER_MIN + (dropoffKmDirect / effectiveSpeedKmh) * 60;
  } else {
    const prepRemaining =
      order.status === 'READY' ? 2 : order.status === 'ACCEPTED' ? PREP_DEFAULT_MIN : PREP_DEFAULT_MIN + 2;
    pickupEtaMin = order.status === 'READY' ? 4 : null;
    deliveryEtaMin = prepRemaining + 4 + (dropoffKmDirect / effectiveSpeedKmh) * 60;
  }

  const totalMin = Math.max(1, Math.round(deliveryEtaMin));
  return {
    pickup_eta_min: pickupEtaMin === null ? null : Math.max(0, Math.round(pickupEtaMin)),
    delivery_eta_min: totalMin,
    total_eta_min: totalMin,
    distance_to_pickup_km: pickupKm === null ? null : Number(pickupKm.toFixed(2)),
    distance_to_dropoff_km: Number(deliveryKm.toFixed(2)),
    estimated_arrival_iso: new Date(now + totalMin * 60_000).toISOString(),
    speed_kmh: Number(effectiveSpeedKmh.toFixed(1)),
    updated_at: new Date(now).toISOString(),
  };
}
