import { ArrowRight, MapPin } from 'lucide-react';
import { CityMap } from './CityMap.tsx';
import {
  formatMoney,
  formatTimeShort,
  statusTextColor,
  type OpsOverview,
  type OrderStatus,
} from '../types.ts';

interface LiveDispatchViewProps {
  data: OpsOverview;
  onSelectOrder: (orderId: string) => void;
  onPayOrder: (orderId: string) => Promise<void>;
  onAdvanceStatus: (orderId: string, nextStatus: OrderStatus) => Promise<void>;
  onAcceptOffer: (riderId: string, offerId: string) => Promise<void>;
}

export function LiveDispatchView({
  data,
  onSelectOrder,
  onPayOrder,
  onAdvanceStatus,
  onAcceptOffer,
}: LiveDispatchViewProps) {
  const activeOrders = data.orders.filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED');
  const freeRiders = data.riders.filter((r) => r.status !== 'offline' && r.active_order_ids.length < r.capacity);
  const offlineRiders = data.riders.filter((r) => r.status === 'offline');

  return (
    <div className="space-y-6">
      {/* Flat KPI strip with subtle hairline vertical dividers */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Active orders</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {activeOrders.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {data.orders.length} total orders
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Free riders</div>
          <div className="mt-1 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
            {freeRiders.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {offlineRiders.length} offline (&gt;60s)
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Avg ETA</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {data.avg_eta_min}m
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            Road &amp; surge adjusted
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Surge factor</div>
          <div
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              data.surge.multiplier > 1.2 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {data.surge.multiplier.toFixed(2)}x
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {data.surge.level} · ratio {data.surge.ratio}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Queue &amp; retries</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {data.queue.metrics.queued}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {data.queue.metrics.total_retries} retries · {data.queue.metrics.batched_assignments} batched
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-xs text-slate-500">Double assigned</div>
          <div
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              data.invariants.ok ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {data.invariants.double_assigned_orders.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {data.queue.metrics.double_assignment_prevented} races blocked
          </div>
        </div>
      </div>

      {/* Main 2-column split: Interactive City Map (anchor) + Live Event Feed */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">City Dispatch Map</h2>
            <div className="text-xs text-slate-500 tabular-nums">
              {data.geo.indexed_members} indexed · {data.geo.total_writes} GeoIndex writes · {data.pending_offers.length} pending offers
            </div>
          </div>
          <CityMap
            restaurants={data.restaurants}
            riders={data.riders}
            orders={data.orders}
            pendingOffers={data.pending_offers}
            onSelectOrder={onSelectOrder}
            height={400}
          />
        </div>

        <div className="flex flex-col rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Live Dispatch Stream</h2>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {data.events.length} events
            </span>
          </div>
          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto px-4" style={{ maxHeight: 386 }}>
            {data.events.slice(0, 18).map((ev) => (
              <div key={ev.id} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    {ev.kind}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {formatTimeShort(ev.at)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-700">{ev.message}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Active Orders Action Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Active Orders</h2>
          <span className="text-xs text-slate-500">Click any order to open live SSE tracker</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="px-4 py-2.5">Order</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Restaurant</th>
                <th className="px-4 py-2.5">Rider / Offer</th>
                <th className="px-4 py-2.5 text-right">ETA</th>
                <th className="px-4 py-2.5 text-right">Total</th>
                <th className="px-4 py-2.5 text-right">Next Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No active orders. Start the simulator or create an order from the Orders tab.
                  </td>
                </tr>
              ) : (
                activeOrders.slice(0, 10).map((ord) => {
                  const pendingOffer = data.pending_offers.find((o) => o.order_id === ord.id);
                  const pendingSec = pendingOffer
                    ? Math.max(0, Math.round((pendingOffer.expires_at_ms - Date.now()) / 1000))
                    : 0;

                  return (
                    <tr key={ord.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3">
                        <button
                          onClick={() => onSelectOrder(ord.id)}
                          className="font-mono font-semibold text-slate-900 hover:text-red-600 transition-colors"
                        >
                          {ord.id}
                        </button>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {ord.payment_status}
                          {ord.batch_group_id ? ` · Batched` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`font-medium ${statusTextColor(ord.status)}`}>
                          {ord.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {ord.restaurant?.name ?? ord.restaurant_id}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {ord.rider ? (
                          <span>
                            {ord.rider.name}{' '}
                            <span className="font-mono text-[11px] text-slate-400">
                              ({ord.rider.active_orders}/{ord.rider.capacity})
                            </span>
                          </span>
                        ) : pendingOffer ? (
                          <span className="text-amber-700">
                            Offered ({pendingSec}s left)
                          </span>
                        ) : (
                          <span className="text-slate-400">Unassigned</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums">
                        {ord.eta ? `${ord.eta.total_eta_min}m` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums">
                        {formatMoney(ord.total)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {ord.status === 'PLACED' && (
                            <button
                              onClick={() => void onPayOrder(ord.id)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              Verify Payment
                            </button>
                          )}
                          {ord.status === 'ACCEPTED' && (
                            <button
                              onClick={() => void onAdvanceStatus(ord.id, 'READY')}
                              className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap"
                            >
                              Mark Ready
                            </button>
                          )}
                          {ord.status === 'READY' && pendingOffer && (
                            <button
                              onClick={() => void onAcceptOffer(pendingOffer.rider_id, pendingOffer.offer_id)}
                              className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                            >
                              Accept Offer
                            </button>
                          )}
                          {ord.status === 'READY' && ord.assigned_rider_id && (
                            <button
                              onClick={() => void onAdvanceStatus(ord.id, 'PICKED_UP')}
                              className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-700 whitespace-nowrap"
                            >
                              Pick Up
                            </button>
                          )}
                          {ord.status === 'PICKED_UP' && (
                            <button
                              onClick={() => void onAdvanceStatus(ord.id, 'DELIVERED')}
                              className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                            >
                              Deliver
                            </button>
                          )}
                          <button
                            onClick={() => onSelectOrder(ord.id)}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
                            title="Track live SSE"
                          >
                            <MapPin className="h-3.5 w-3.5" />
                            Track
                            <ArrowRight className="h-3 w-3" />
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
    </div>
  );
}
