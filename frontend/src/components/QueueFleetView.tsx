import { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import type { OpsOverview } from '../types.ts';

interface QueueFleetViewProps {
  data: OpsOverview;
  onAcceptOffer: (riderId: string, offerId: string) => Promise<void>;
  onDeclineOffer: (riderId: string, offerId: string) => Promise<void>;
  onPingRider: (riderId: string, lat: number, lng: number) => Promise<void>;
}

export function QueueFleetView({
  data,
  onAcceptOffer,
  onDeclineOffer,
  onPingRider,
}: QueueFleetViewProps) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const m = data.queue.metrics;
  const nowMs = Date.now();

  return (
    <div className="space-y-6">
      {/* Queue Stats Strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-4 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Queued jobs</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">{m.queued}</div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Completed</div>
          <div className="mt-1 font-mono text-xl font-semibold text-emerald-700 tabular-nums">{m.completed}</div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Offers expired</div>
          <div className="mt-1 font-mono text-xl font-semibold text-amber-700 tabular-nums">{m.offers_expired}</div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Late accept blocked</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {m.late_accept_rejections}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Capacity blocked</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {m.capacity_rejections}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Dead letter (DLQ)</div>
          <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${m.dlq > 0 ? 'text-red-700' : 'text-slate-900'}`}>
            {m.dlq}
          </div>
        </div>
      </div>

      {/* Pending 30s Dispatch Offers */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Active Offers ({Math.round(data.config.offer_ttl_ms / 1000)}s Expiry Timer)</h2>
            <p className="text-xs text-slate-500">
              Unanswered offers expire automatically and re-queue the order to the next nearest eligible rider.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {data.pending_offers.length} pending
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="px-4 py-2.5">Offer</th>
                <th className="px-4 py-2.5">Order</th>
                <th className="px-4 py-2.5">Rider</th>
                <th className="px-4 py-2.5 text-right">Distance</th>
                <th className="px-4 py-2.5 text-right">Attempt</th>
                <th className="px-4 py-2.5 text-right">Expires In</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.pending_offers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No pending offers right now. Mark an ACCEPTED order as READY to trigger async dispatch.
                  </td>
                </tr>
              ) : (
                data.pending_offers.map((offer) => {
                  const remaining = Math.max(0, Math.round((offer.expires_at_ms - nowMs) / 1000));
                  const rider = data.riders.find((r) => r.id === offer.rider_id);
                  return (
                    <tr key={offer.offer_id}>
                      <td className="px-4 py-3 font-mono font-medium text-slate-900">{offer.offer_id}</td>
                      <td className="px-4 py-3 font-mono text-slate-700">
                        {offer.order_id}
                        {offer.batched_with_order_id && (
                          <span className="ml-1.5 text-[10px] text-sky-700">
                            batched w/ {offer.batched_with_order_id}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{rider?.name ?? offer.rider_id}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{offer.distance_km} km</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">#{offer.attempt_number}</td>
                      <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${remaining <= 8 ? 'text-red-600' : 'text-amber-700'}`}>
                        {remaining}s
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button
                            onClick={() => void onAcceptOffer(offer.rider_id, offer.offer_id)}
                            className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                          >
                            Accept
                          </button>
                          <button
                            onClick={() => void onDeclineOffer(offer.rider_id, offer.offer_id)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Decline
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Riders Fleet & GeoIndex Heartbeat Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Rider Fleet &amp; GeoIndex State</h2>
            <p className="text-xs text-slate-500">
              {data.geo.indexed_members} online riders across {data.geo.active_cells} grid cells · Riders silent &gt;{Math.round(data.config.rider_offline_after_ms / 1000)}s transition to offline.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {data.geo.total_queries} radius searches
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="px-4 py-2.5">Rider</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Coordinates</th>
                <th className="px-4 py-2.5 text-right">Load</th>
                <th className="px-4 py-2.5 text-right">Last Ping</th>
                <th className="px-4 py-2.5 text-right">Pings</th>
                <th className="px-4 py-2.5 text-right">Test Ping</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.riders.map((rider) => {
                const ageSec = Math.max(0, Math.round((nowMs - rider.last_ping_ms) / 1000));
                const isOffline = rider.status === 'offline';
                return (
                  <tr key={rider.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{rider.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {rider.id} · {rider.vehicle}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`font-medium ${
                          rider.status === 'available'
                            ? 'text-emerald-700'
                            : rider.status === 'busy'
                            ? 'text-sky-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {rider.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 tabular-nums">
                      {rider.lat.toFixed(4)}, {rider.lng.toFixed(4)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                      {rider.active_order_ids.length}/{rider.capacity}
                    </td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${isOffline ? 'text-red-600' : 'text-slate-600'}`}>
                      {ageSec}s ago
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {rider.ping_count}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() =>
                          void onPingRider(
                            rider.id,
                            rider.lat + (Math.random() - 0.5) * 0.002,
                            rider.lng + (Math.random() - 0.5) * 0.002
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Navigation className="h-3 w-3" />
                        Ping
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
