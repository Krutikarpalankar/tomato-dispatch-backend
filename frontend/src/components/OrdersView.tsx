import { useEffect, useState } from 'react';
import { Plus, Radio, Search, X } from 'lucide-react';
import { CityMap } from './CityMap.tsx';
import {
  formatMoney,
  formatTimeShort,
  statusTextColor,
  type OpsOverview,
  type OrderRecord,
  type OrderStatus,
} from '../types.ts';

interface OrdersViewProps {
  data: OpsOverview;
  selectedOrderId: string | null;
  onSelectOrder: (id: string | null) => void;
  onCreateOrder: (payload: {
    restaurant_id: string;
    item_name: string;
    price: number;
    idempotency_key: string;
  }) => Promise<{ order: OrderRecord; replayed: boolean } | null>;
  onPayOrder: (orderId: string) => Promise<void>;
  onAdvanceStatus: (orderId: string, status: OrderStatus) => Promise<void>;
  onAcceptOffer: (riderId: string, offerId: string) => Promise<void>;
  onDeclineOffer: (riderId: string, offerId: string) => Promise<void>;
}

const FILTERS: Array<'ALL' | OrderStatus> = ['ALL', 'PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'];

interface SseEventRow {
  id: number;
  event: string;
  at: string;
  summary: string;
}

export function OrdersView({
  data,
  selectedOrderId,
  onSelectOrder,
  onCreateOrder,
  onPayOrder,
  onAdvanceStatus,
  onAcceptOffer,
  onDeclineOffer,
}: OrdersViewProps) {
  const [filter, setFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [restaurantId, setRestaurantId] = useState(data.restaurants[0]?.id ?? 'rest_truffle');
  const [itemName, setItemName] = useState('Classic Margherita Pizza');
  const [price, setPrice] = useState('420');
  const [idemKey, setIdemKey] = useState(`idem_${Date.now()}`);
  const [createNote, setCreateNote] = useState<string | null>(null);

  // Live SSE tracking state for the selected order
  const [trackedOrder, setTrackedOrder] = useState<OrderRecord | null>(null);
  const [sseState, setSseState] = useState<'idle' | 'connected' | 'error'>('idle');
  const [sseEvents, setSseEvents] = useState<SseEventRow[]>([]);

  useEffect(() => {
    if (!selectedOrderId) {
      setTrackedOrder(null);
      setSseState('idle');
      setSseEvents([]);
      return;
    }

    const es = new EventSource(`/api/orders/${encodeURIComponent(selectedOrderId)}/track`);
    let seq = 0;
    const pushEvent = (event: string, summary: string) => {
      setSseEvents((prev) => [
        { id: ++seq, event, at: new Date().toISOString(), summary },
        ...prev.slice(0, 14),
      ]);
    };

    es.onopen = () => setSseState('connected');
    es.onerror = () => setSseState('error');

    es.addEventListener('snapshot', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as OrderRecord;
      setTrackedOrder(payload);
      setSseState('connected');
      pushEvent('snapshot', `Loaded ${payload.id} (${payload.status})`);
    });

    es.addEventListener('status', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { status: OrderStatus; eta?: OrderRecord['eta'] };
      setTrackedOrder((prev) => (prev ? { ...prev, status: payload.status, eta: payload.eta ?? prev.eta } : prev));
      pushEvent('status', `Status → ${payload.status}`);
    });

    es.addEventListener('location', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { lat: number; lng: number; speed_kmh: number; eta?: OrderRecord['eta'] };
      setTrackedOrder((prev) =>
        prev
          ? {
              ...prev,
              eta: payload.eta ?? prev.eta,
              rider: prev.rider
                ? { ...prev.rider, lat: payload.lat, lng: payload.lng, speed_kmh: payload.speed_kmh }
                : prev.rider,
            }
          : prev
      );
      pushEvent('location', `GPS ${payload.lat.toFixed(4)}, ${payload.lng.toFixed(4)} (${payload.speed_kmh.toFixed(0)} km/h)`);
    });

    es.addEventListener('eta', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { eta: OrderRecord['eta'] };
      setTrackedOrder((prev) => (prev ? { ...prev, eta: payload.eta } : prev));
      if (payload.eta) {
        pushEvent('eta', `ETA updated → ${payload.eta.total_eta_min} min (${payload.eta.distance_to_dropoff_km} km)`);
      }
    });

    es.addEventListener('offer', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { offer_id: string; status: string; rider_name?: string };
      pushEvent('offer', `Offer ${payload.offer_id} ${payload.status}${payload.rider_name ? ` (${payload.rider_name})` : ''}`);
    });

    return () => {
      es.close();
    };
  }, [selectedOrderId]);

  const liveSelected =
    selectedOrderId
      ? data.orders.find((o) => o.id === selectedOrderId) ?? trackedOrder
      : null;

  const filtered = data.orders.filter((o) => {
    if (filter !== 'ALL' && o.status !== filter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        o.id.toLowerCase().includes(q) ||
        (o.restaurant?.name || '').toLowerCase().includes(q) ||
        (o.rider?.name || '').toLowerCase().includes(q) ||
        o.idempotency_key.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onCreateOrder({
      restaurant_id: restaurantId,
      item_name: itemName.trim() || 'Tomato Combo Meal',
      price: Math.max(10, Number(price) || 299),
      idempotency_key: idemKey.trim() || `idem_${Date.now()}`,
    });
    if (res) {
      setCreateNote(
        res.replayed
          ? `Idempotent replay: returned existing order ${res.order.id} (no duplicate created).`
          : `Created order ${res.order.id}. Click Submit again with the same key to verify idempotency.`
      );
      onSelectOrder(res.order.id);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {FILTERS.map((st) => (
            <button
              key={st}
              onClick={() => setFilter(st)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                filter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? 'All' : st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order or key..."
              className="h-8 w-48 rounded-md border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
            />
          </div>
          <button
            onClick={() => {
              setShowCreate((v) => !v);
              setCreateNote(null);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            New Order
          </button>
        </div>
      </div>

      {/* Inline Idempotent Order Creator */}
      {showCreate && (
        <form
          onSubmit={(e) => void handleSubmitOrder(e)}
          className="rounded-lg border border-slate-200 bg-white p-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Create Order (Idempotency-Key Enforced)</h3>
              <p className="text-xs text-slate-500">
                Reuse the same key twice to confirm `POST /api/orders` returns the original order instead of duplicating it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Restaurant</span>
              <select
                value={restaurantId}
                onChange={(e) => setRestaurantId(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
              >
                {data.restaurants.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Item</span>
              <input
                type="text"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Price (INR)</span>
              <input
                type="number"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">Idempotency-Key</span>
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={idemKey}
                  onChange={(e) => setIdemKey(e.target.value)}
                  className="h-9 flex-1 rounded-md border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setIdemKey(`idem_${Date.now()}`)}
                  className="h-9 rounded-md border border-slate-200 px-2 text-[11px] text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                >
                  New
                </button>
              </div>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600">{createNote || 'Payment webhook must verify before ACCEPTED.'}</div>
            <button
              type="submit"
              className="rounded-md bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              Submit Order
            </button>
          </div>
        </form>
      )}

      {/* Main split: Orders Table + Live SSE Order Tracker */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className={`overflow-hidden rounded-lg border border-slate-200 bg-white ${liveSelected ? 'xl:col-span-3' : 'xl:col-span-5'}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="px-4 py-2.5">Order ID</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Payment</th>
                  <th className="px-4 py-2.5">Rider</th>
                  <th className="px-4 py-2.5 text-right">ETA</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No orders match the current filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((ord) => {
                    const selected = selectedOrderId === ord.id;
                    return (
                      <tr
                        key={ord.id}
                        onClick={() => onSelectOrder(ord.id)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-red-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900">{ord.id}</div>
                          <div className="mt-0.5 truncate max-w-[180px] text-[11px] text-slate-400">
                            {ord.restaurant?.name ?? ord.restaurant_id}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-medium ${statusTextColor(ord.status)}`}>{ord.status}</span>
                          {ord.delay_classification && (
                            <div className="mt-0.5 text-[10px] text-amber-700">
                              {ord.delay_classification.category}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[11px] text-slate-600">{ord.payment_status}</td>
                        <td className="px-4 py-3 text-slate-700">
                          {ord.rider?.name ?? (
                            <span className="text-slate-400">Unassigned</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums">
                          {ord.status === 'DELIVERED' ? 'Done' : ord.eta ? `${ord.eta.total_eta_min}m` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums">
                          {formatMoney(ord.total)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live SSE Order Tracker Side Panel */}
        {liveSelected && (
          <div className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4 xl:col-span-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-mono text-sm font-semibold text-slate-900">{liveSelected.id}</h3>
                  <span className={`text-xs font-semibold ${statusTextColor(liveSelected.status)}`}>
                    {liveSelected.status}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Radio className={`h-3 w-3 ${sseState === 'connected' ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <span>
                    SSE {sseState === 'connected' ? 'streaming live' : sseState} · Key {liveSelected.idempotency_key.slice(0, 14)}
                  </span>
                </div>
              </div>
              <button
                onClick={() => onSelectOrder(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Dynamic ETA summary */}
            <div className="grid grid-cols-3 divide-x divide-slate-200 rounded-md border border-slate-200 bg-slate-50 py-2.5 text-center">
              <div>
                <div className="text-[10px] text-slate-500">ETA</div>
                <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {liveSelected.eta ? `${liveSelected.eta.total_eta_min}m` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Distance</div>
                <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {liveSelected.eta ? `${liveSelected.eta.distance_to_dropoff_km}km` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Total</div>
                <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {formatMoney(liveSelected.total)}
                </div>
              </div>
            </div>

            {/* Mini focused map */}
            <CityMap
              restaurants={data.restaurants}
              riders={data.riders}
              orders={[liveSelected]}
              pendingOffers={data.pending_offers.filter((o) => o.order_id === liveSelected.id)}
              selectedOrderId={liveSelected.id}
              height={180}
            />

            {/* State Machine Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {liveSelected.status === 'PLACED' && (
                <button
                  onClick={() => void onPayOrder(liveSelected.id)}
                  className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  Verify Payment Webhook
                </button>
              )}
              {liveSelected.status === 'ACCEPTED' && (
                <button
                  onClick={() => void onAdvanceStatus(liveSelected.id, 'READY')}
                  className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                >
                  Mark Ready (Enqueue Dispatch)
                </button>
              )}
              {liveSelected.status === 'READY' && liveSelected.assigned_rider_id && (
                <button
                  onClick={() => void onAdvanceStatus(liveSelected.id, 'PICKED_UP')}
                  className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 whitespace-nowrap"
                >
                  Mark Picked Up
                </button>
              )}
              {liveSelected.status === 'PICKED_UP' && (
                <button
                  onClick={() => void onAdvanceStatus(liveSelected.id, 'DELIVERED')}
                  className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  Mark Delivered
                </button>
              )}
              {['PLACED', 'ACCEPTED', 'READY'].includes(liveSelected.status) && (
                <button
                  onClick={() => void onAdvanceStatus(liveSelected.id, 'CANCELLED')}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Cancel
                </button>
              )}
            </div>

            {/* Pending offer action card */}
            {data.pending_offers
              .filter((o) => o.order_id === liveSelected.id)
              .map((offer) => {
                const sec = Math.max(0, Math.round((offer.expires_at_ms - Date.now()) / 1000));
                return (
                  <div
                    key={offer.offer_id}
                    className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between font-medium text-amber-900">
                      <span>Pending offer {offer.offer_id}</span>
                      <span className="font-mono tabular-nums">{sec}s left</span>
                    </div>
                    <div className="mt-1 text-[11px] text-amber-800">
                      Rider {offer.rider_id} · {offer.distance_km} km away · Attempt #{offer.attempt_number}
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={() => void onAcceptOffer(offer.rider_id, offer.offer_id)}
                        className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                      >
                        Accept
                      </button>
                      <button
                        onClick={() => void onDeclineOffer(offer.rider_id, offer.offer_id)}
                        className="rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                      >
                        Decline (Retry Next)
                      </button>
                    </div>
                  </div>
                );
              })}

            {/* Order timeline */}
            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-900">Audit Timeline</div>
              <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                {[...liveSelected.timeline].reverse().map((t, i) => (
                  <div key={i} className="border-b border-slate-100 pb-2 text-xs last:border-0">
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span className="uppercase">{t.type}</span>
                      <span className="font-mono tabular-nums">{formatTimeShort(t.at)}</span>
                    </div>
                    <div className="mt-0.5 text-slate-700">{t.message}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Live SSE frames received */}
            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-900">
                Incoming SSE Events ({sseEvents.length})
              </div>
              <div className="max-h-28 overflow-y-auto rounded bg-slate-900 p-2.5 font-mono text-[10px] leading-relaxed text-slate-200">
                {sseEvents.length === 0 ? (
                  <div className="text-slate-400">Waiting for stream events...</div>
                ) : (
                  sseEvents.map((ev) => (
                    <div key={ev.id} className="truncate">
                      <span className="text-emerald-400">{ev.event}</span>{' '}
                      <span className="text-slate-500">{formatTimeShort(ev.at)}</span> {ev.summary}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
