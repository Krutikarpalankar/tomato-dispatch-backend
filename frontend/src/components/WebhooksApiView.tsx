import { useState } from 'react';
import { ExternalLink, Play, ShieldCheck } from 'lucide-react';
import { formatTimeShort, type OpsOverview } from '../types.ts';

interface WebhooksApiViewProps {
  data: OpsOverview;
  adminToken: string | null;
  onRefresh: () => void;
}

export function WebhooksApiView({ data, adminToken, onRefresh }: WebhooksApiViewProps) {
  const [orderId, setOrderId] = useState(
    data.orders.find((o) => o.status === 'PLACED')?.id ?? data.orders[0]?.id ?? 'ord_1004'
  );
  const [webhookResp, setWebhookResp] = useState<{ status: number; body: unknown } | null>(null);
  const [raceResult, setRaceResult] = useState<{
    order_id: string;
    concurrent_attempts: number;
    accepted_count: number;
    rejected_count: number;
    zero_double_assignment: boolean;
    attempts: Array<{ rider_id: string; status: number; outcome: string }>;
  } | null>(null);
  const [evalResult, setEvalResult] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const authHeaders = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
  });

  const fireWebhook = async (mode: 'valid' | 'forged' | 'replayed_timestamp' | 'duplicate') => {
    setBusy(mode);
    try {
      const res = await fetch('/api/payments/simulate-webhook', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ order_id: orderId, mode }),
      });
      const body = await res.json();
      setWebhookResp({ status: res.status, body });
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const runRaceTest = async () => {
    setBusy('race');
    try {
      const res = await fetch('/api/ops/run-race-test', {
        method: 'POST',
        headers: authHeaders(),
      });
      const body = await res.json();
      setRaceResult(body);
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const testEvalActors = async () => {
    setBusy('eval');
    try {
      const res = await fetch('/api/eval/actors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riders: 3,
          restaurants: 1,
          customers: 1,
          near: { lat: 12.9716, lng: 77.5946 },
          rider_capacity: 2,
        }),
      });
      const body = await res.json();
      setEvalResult(body);
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Row 1: Payment Webhook Security Tester + Concurrency Race Test */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Payment Webhook Verifier (HMAC-SHA256)</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Verifies `X-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;`, ±300s timestamp window, and event ID idempotency.
              </p>
            </div>
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <select
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              className="h-8 rounded-md border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
            >
              {data.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} ({o.status} · {o.payment_status})
                </option>
              ))}
            </select>
            <button
              onClick={() => void fireWebhook('valid')}
              disabled={busy !== null}
              className="h-8 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Send Valid
            </button>
            <button
              onClick={() => void fireWebhook('forged')}
              disabled={busy !== null}
              className="h-8 rounded-md border border-red-200 bg-red-50 px-3 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
            >
              Test Forged
            </button>
            <button
              onClick={() => void fireWebhook('replayed_timestamp')}
              disabled={busy !== null}
              className="h-8 rounded-md border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              Test Stale TS
            </button>
            <button
              onClick={() => void fireWebhook('duplicate')}
              disabled={busy !== null}
              className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Test Duplicate ID
            </button>
          </div>

          {webhookResp && (
            <pre className="mt-4 max-h-44 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-[11px] text-slate-200">
              {`HTTP ${webhookResp.status}\n${JSON.stringify(webhookResp.body, null, 2)}`}
            </pre>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Concurrency Race Stress Test</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Fires 8 parallel offer acceptances against the same order simultaneously to verify zero double assignment.
              </p>
            </div>
            <button
              onClick={() => void runRaceTest()}
              disabled={busy !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Run Race Test
            </button>
          </div>

          {raceResult ? (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-3 divide-x divide-slate-200 rounded-md border border-slate-200 bg-slate-50 py-2 text-center text-xs">
                <div>
                  <div className="text-[10px] text-slate-500">Accepted</div>
                  <div className="font-mono text-base font-semibold text-emerald-700 tabular-nums">
                    {raceResult.accepted_count}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Safely Rejected</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                    {raceResult.rejected_count}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Invariant</div>
                  <div className={`font-mono text-base font-semibold ${raceResult.zero_double_assignment ? 'text-emerald-700' : 'text-red-700'}`}>
                    {raceResult.zero_double_assignment ? 'PASS' : 'FAIL'}
                  </div>
                </div>
              </div>
              <div className="max-h-32 overflow-y-auto rounded bg-slate-900 p-2.5 font-mono text-[10px] text-slate-300">
                {raceResult.attempts.map((a, i) => (
                  <div key={i} className="flex justify-between">
                    <span>{a.rider_id}</span>
                    <span className={a.status === 200 ? 'text-emerald-400' : 'text-amber-300'}>
                      HTTP {a.status} · {a.outcome}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-md border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
              Click Run Race Test to spawn 8 riders, create &amp; pay an order, enqueue dispatch, and race 8 concurrent accept calls.
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Webhook Audit Log */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Webhook Verification Audit Log</h2>
          <span className="text-xs text-slate-500">
            Env WEBHOOK_SECRET: {data.config.webhook_secret_configured ? 'configured' : 'ephemeral fallback (set in Secrets)'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="px-4 py-2.5">Time</th>
                <th className="px-4 py-2.5">Event ID</th>
                <th className="px-4 py-2.5">Order</th>
                <th className="px-4 py-2.5">Outcome</th>
                <th className="px-4 py-2.5 text-right">HTTP</th>
                <th className="px-4 py-2.5">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.webhooks.map((wh) => (
                <tr key={wh.id}>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    {formatTimeShort(wh.received_at)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-900">{wh.event_id ?? '—'}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">{wh.order_id ?? '—'}</td>
                  <td
                    className={`px-4 py-2.5 font-medium ${
                      wh.outcome === 'accepted'
                        ? 'text-emerald-700'
                        : wh.outcome === 'duplicate'
                        ? 'text-sky-700'
                        : 'text-red-700'
                    }`}
                  >
                    {wh.outcome}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                    {wh.http_status}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{wh.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Row 3: Evaluation Contract & OpenAPI Links */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Evaluation Test Hooks &amp; OpenAPI Contract</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Exact contract ready for automated Round 2 harness · Store: {data.config.database_mode} · Geo: {data.config.redis_mode}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void testEvalActors()}
              disabled={busy !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Test POST /api/eval/actors
            </button>
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              Open /docs
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 font-mono text-[11px] text-slate-700 sm:grid-cols-2 lg:grid-cols-3">
          {[
            'POST /api/eval/actors',
            'POST /api/orders (Idempotency-Key)',
            'POST /api/orders/:id/status',
            'GET /api/orders/:id',
            'GET /api/orders/:id/track (SSE)',
            'POST /api/riders/:id/location',
            'GET /api/riders/:id/offers',
            'POST /api/riders/:id/offers/:offerId/accept',
            'POST /api/payments/webhook (HMAC)',
            'POST /api/support/ask (Gemini)',
            'GET /docs (OpenAPI HTML)',
            'GET /openapi.json (OpenAPI 3.1)',
          ].map((ep) => (
            <div key={ep} className="rounded border border-slate-200 bg-slate-50 px-3 py-2 truncate">
              {ep}
            </div>
          ))}
        </div>

        {evalResult !== null && (
          <pre className="mt-4 max-h-48 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-[11px] text-slate-200">
            {JSON.stringify(evalResult, null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}
