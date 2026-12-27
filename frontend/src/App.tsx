import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Coffee,
  ExternalLink,
  Layers,
  ListOrdered,
  MessageSquare,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { AiSupportView } from './components/AiSupportView.tsx';
import { LiveDispatchView } from './components/LiveDispatchView.tsx';
import { OrdersView } from './components/OrdersView.tsx';
import { QueueFleetView } from './components/QueueFleetView.tsx';
import { SpringBootView } from './components/SpringBootView.tsx';
import { WebhooksApiView } from './components/WebhooksApiView.tsx';
import type { OpsOverview, OrderRecord, OrderStatus } from './types.ts';

type TabKey = 'dispatch' | 'orders' | 'queue' | 'support' | 'webhooks' | 'spring';

const NAV_ITEMS: Array<{ key: TabKey; label: string; icon: typeof Activity }> = [
  { key: 'dispatch', label: 'Live Dispatch', icon: Activity },
  { key: 'orders', label: 'Orders & Track', icon: ListOrdered },
  { key: 'queue', label: 'Queue & Fleet', icon: Layers },
  { key: 'support', label: 'AI Support', icon: MessageSquare },
  { key: 'webhooks', label: 'Webhooks & API', icon: ShieldCheck },
  { key: 'spring', label: 'Spring Boot', icon: Coffee },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('spring');
  const [data, setData] = useState<OpsOverview | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const showToast = useCallback((kind: 'ok' | 'error', text: string) => {
    setToast({ kind, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const refreshOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/ops/overview');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as OpsOverview;
      setData(json);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach Tomato Dispatch backend.');
    }
  }, []);

  // Acquire in-memory JWT token for admin console actions
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'admin', actor_id: 'ops_console', name: 'Ops Console' }),
        });
        if (res.ok) {
          const json = (await res.json()) as { token: string };
          if (active) setAdminToken(json.token);
        }
      } catch {
        // Non-fatal; read-only views still render
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to live operations SSE stream
  useEffect(() => {
    void refreshOverview();
    const es = new EventSource('/api/ops/stream');
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener('snapshot', (e) => {
      try {
        const snap = JSON.parse((e as MessageEvent).data) as OpsOverview;
        setData(snap);
        setSseConnected(true);
        setLoadError(null);
      } catch {
        // Ignore malformed event
      }
    });
    return () => {
      es.close();
    };
  }, [refreshOverview]);

  const authHeaders = useCallback(
    (): Record<string, string> => ({
      'Content-Type': 'application/json',
      ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
    }),
    [adminToken]
  );

  const handleToggleSimulator = async () => {
    if (!data) return;
    const running = data.simulator.running;
    const url = running ? '/api/ops/simulator/stop' : '/api/ops/simulator/start';
    const res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ mode: 'normal' }),
    });
    if (res.ok) {
      showToast('ok', running ? 'Fleet simulator stopped.' : 'Fleet simulator started — live GPS pings active.');
      void refreshOverview();
    } else {
      showToast('error', 'Failed to toggle simulator.');
    }
  };

  const handleReset = async () => {
    const res = await fetch('/api/ops/reset', {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.ok) {
      const snap = (await res.json()) as OpsOverview;
      setData(snap);
      setSelectedOrderId(null);
      showToast('ok', 'Demo city state reset.');
    }
  };

  const handlePayOrder = async (orderId: string) => {
    const res = await fetch('/api/payments/simulate-webhook', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ order_id: orderId, mode: 'valid' }),
    });
    const json = await res.json();
    if (res.ok) {
      showToast('ok', `Signed webhook verified for ${orderId}.`);
      void refreshOverview();
    } else {
      showToast('error', json?.error?.message || json?.message || 'Payment webhook failed.');
    }
  };

  const handleAdvanceStatus = async (orderId: string, nextStatus: OrderStatus) => {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ status: nextStatus }),
    });
    const json = await res.json();
    if (res.ok) {
      showToast(
        'ok',
        nextStatus === 'READY'
          ? `${orderId} marked READY — queued for async dispatch.`
          : `${orderId} transitioned to ${nextStatus}.`
      );
      void refreshOverview();
    } else {
      showToast('error', json?.error?.message || 'Transition rejected.');
    }
  };

  const handleAcceptOffer = async (riderId: string, offerId: string) => {
    const res = await fetch(
      `/api/riders/${encodeURIComponent(riderId)}/offers/${encodeURIComponent(offerId)}/accept`,
      { method: 'POST', headers: authHeaders() }
    );
    const json = await res.json();
    if (res.ok) {
      showToast('ok', `Offer ${offerId} accepted atomically.`);
      void refreshOverview();
    } else {
      showToast('error', json?.error?.message || 'Offer could not be accepted.');
    }
  };

  const handleDeclineOffer = async (riderId: string, offerId: string) => {
    const res = await fetch(
      `/api/riders/${encodeURIComponent(riderId)}/offers/${encodeURIComponent(offerId)}/decline`,
      { method: 'POST', headers: authHeaders() }
    );
    const json = await res.json();
    if (res.ok) {
      showToast('ok', `Offer declined — order re-queued for next nearest rider.`);
      void refreshOverview();
    } else {
      showToast('error', json?.error?.message || 'Failed to decline offer.');
    }
  };

  const handlePingRider = async (riderId: string, lat: number, lng: number) => {
    const res = await fetch(`/api/riders/${encodeURIComponent(riderId)}/location`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ lat, lng, speed_kmh: 24 }),
    });
    if (res.ok) {
      showToast('ok', `GPS ping ingested for ${riderId}.`);
      void refreshOverview();
    } else {
      showToast('error', 'Failed to ingest GPS ping.');
    }
  };

  const handleCreateOrder = async (payload: {
    restaurant_id: string;
    item_name: string;
    price: number;
    idempotency_key: string;
  }): Promise<{ order: OrderRecord; replayed: boolean } | null> => {
    const rest = data?.restaurants.find((r) => r.id === payload.restaurant_id);
    const dropoff = {
      lat: (rest?.lat ?? 12.9716) + (Math.random() - 0.5) * 0.02,
      lng: (rest?.lng ?? 77.5946) + (Math.random() - 0.5) * 0.02,
    };
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: {
        ...authHeaders(),
        'Idempotency-Key': payload.idempotency_key,
      },
      body: JSON.stringify({
        customer_id: data?.customers[0]?.id ?? 'cust_ananya',
        restaurant_id: payload.restaurant_id,
        items: [{ name: payload.item_name, qty: 1, price: payload.price }],
        dropoff,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast('error', json?.error?.message || 'Order creation failed.');
      return null;
    }
    const replayed = res.headers.get('Idempotent-Replay') === 'true' || res.status === 200;
    showToast('ok', replayed ? `Idempotent replay: ${json.id}` : `Order ${json.id} placed.`);
    void refreshOverview();
    return { order: json as OrderRecord, replayed };
  };

  const handleSelectOrderFromMap = (orderId: string) => {
    setSelectedOrderId(orderId);
    setTab('orders');
  };

  const activeLabel = NAV_ITEMS.find((n) => n.key === tab)?.label ?? 'Live Dispatch';

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="hidden w-[228px] shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-14 items-center border-b border-slate-200 px-5">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Tomato Dispatch
          </span>
        </div>

        <nav className="flex-1 space-y-0.5 p-3">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-red-50 text-red-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-slate-200 p-4 text-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span>Realtime stream</span>
            <span className={`font-medium ${sseConnected ? 'text-emerald-700' : 'text-slate-400'}`}>
              {sseConnected ? 'Connected' : 'Connecting'}
            </span>
          </div>
          <a
            href="/docs"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            <span>OpenAPI Docs</span>
            <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
          </a>
          <button
            onClick={() => void handleReset()}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-5">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="font-semibold text-slate-400 lg:hidden">Tomato</span>
            <span className="hidden text-slate-400 lg:inline">Operations</span>
            <span className="text-slate-300">/</span>
            <h1 className="truncate font-semibold text-slate-900">{activeLabel}</h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => void handleToggleSimulator()}
              disabled={!data}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                data?.simulator.running
                  ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  : 'bg-red-600 text-white hover:bg-red-700'
              }`}
            >
              {data?.simulator.running ? (
                <>
                  <Square className="h-3 w-3" />
                  Stop Simulator
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  Start Simulator
                </>
              )}
            </button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden">
          {NAV_ITEMS.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === key ? 'bg-red-50 text-red-700' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Inline Toast Feedback */}
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-md border border-slate-200 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
            <span className={toast.kind === 'error' ? 'text-red-300' : 'text-emerald-300'}>
              {toast.kind === 'error' ? 'Rejected: ' : ''}
            </span>
            {toast.text}
          </div>
        )}

        {/* Viewport */}
        <main className="mx-auto w-full max-w-[1380px] flex-1 p-5 sm:p-6">
          {loadError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">
              Unable to load backend state: {loadError}
            </div>
          ) : !data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-6">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-20 animate-pulse rounded-lg border border-slate-200 bg-white" />
                ))}
              </div>
              <div className="h-[400px] animate-pulse rounded-lg border border-slate-200 bg-white" />
            </div>
          ) : tab === 'dispatch' ? (
            <LiveDispatchView
              data={data}
              onSelectOrder={handleSelectOrderFromMap}
              onPayOrder={handlePayOrder}
              onAdvanceStatus={handleAdvanceStatus}
              onAcceptOffer={handleAcceptOffer}
            />
          ) : tab === 'orders' ? (
            <OrdersView
              data={data}
              selectedOrderId={selectedOrderId}
              onSelectOrder={setSelectedOrderId}
              onCreateOrder={handleCreateOrder}
              onPayOrder={handlePayOrder}
              onAdvanceStatus={handleAdvanceStatus}
              onAcceptOffer={handleAcceptOffer}
              onDeclineOffer={handleDeclineOffer}
            />
          ) : tab === 'queue' ? (
            <QueueFleetView
              data={data}
              onAcceptOffer={handleAcceptOffer}
              onDeclineOffer={handleDeclineOffer}
              onPingRider={handlePingRider}
            />
          ) : tab === 'support' ? (
            <AiSupportView data={data} onRefresh={() => void refreshOverview()} />
          ) : tab === 'spring' ? (
            <SpringBootView />
          ) : (
            <WebhooksApiView
              data={data}
              adminToken={adminToken}
              onRefresh={() => void refreshOverview()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
