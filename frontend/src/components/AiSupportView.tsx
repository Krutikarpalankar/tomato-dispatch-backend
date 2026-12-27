import { useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { formatTimeShort, type OpsOverview } from '../types.ts';

interface ToolTrace {
  name: string;
  arguments: Record<string, unknown>;
  result: Record<string, unknown>;
}

interface SupportMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  order_id?: string | null;
  at: string;
  grounded?: boolean;
  tool_calls?: ToolTrace[];
  delay_classification?: {
    order_id: string;
    category: string;
    severity: string;
    summary: string;
  } | null;
}

interface AiSupportViewProps {
  data: OpsOverview;
  onRefresh: () => void;
}

export function AiSupportView({ data, onRefresh }: AiSupportViewProps) {
  const [selectedOrderId, setSelectedOrderId] = useState(data.orders[0]?.id ?? 'ord_1001');
  const [question, setQuestion] = useState('Why is my order late and where is the rider right now?');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<SupportMessage[]>([]);

  const askSupport = async (customQuestion?: string) => {
    const q = (customQuestion ?? question).trim();
    if (!q || loading) return;
    setLoading(true);
    setMessages((prev) => [
      ...prev,
      {
        id: `u_${Date.now()}`,
        role: 'user',
        text: q,
        order_id: selectedOrderId || null,
        at: new Date().toISOString(),
      },
    ]);

    try {
      const res = await fetch('/api/support/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          order_id: selectedOrderId || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'error',
            text: json?.error?.message || `Request failed with HTTP ${res.status}`,
            at: new Date().toISOString(),
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: json.answer,
            order_id: json.order_id,
            at: json.answered_at || new Date().toISOString(),
            grounded: json.grounded,
            tool_calls: json.tool_calls,
            delay_classification: json.delay_classification,
          },
        ]);
        onRefresh();
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'error',
          text: err instanceof Error ? err.message : 'Network error calling support endpoint.',
          at: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      {/* Main Grounded Support Desk */}
      <div className="flex flex-col rounded-lg border border-slate-200 bg-white xl:col-span-2">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">Grounded Customer Support</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Powered by `POST /api/support/ask` with real Gemini tool calls against live order, queue, and rider GPS state.
          </p>
        </div>

        {/* Order context & quick prompts */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-5 py-3">
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <span>Order</span>
            <select
              value={selectedOrderId}
              onChange={(e) => setSelectedOrderId(e.target.value)}
              className="h-8 rounded-md border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
            >
              <option value="">None (mention ID in prompt)</option>
              {data.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} · {o.status}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex flex-wrap gap-1.5">
            <button
              onClick={() => void askSupport('Where is my order?')}
              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              Where is my order?
            </button>
            <button
              onClick={() => void askSupport('Why is it late? Please classify the delay reason for ops.')}
              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              Why is it late?
            </button>
          </div>
        </div>

        {/* Messages + Tool call trace */}
        <div className="min-h-[340px] flex-1 space-y-4 overflow-y-auto p-5" style={{ maxHeight: 500 }}>
          {messages.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-xs text-slate-500">
              Select an order and ask a question to inspect live tool calls (`get_order_status`, `get_dispatch_history`, `get_rider_telemetry`, `classify_and_record_delay`).
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-medium text-slate-600">
                    {msg.role === 'user' ? 'Customer' : msg.role === 'assistant' ? 'Support Desk' : 'Error'}
                    {msg.grounded ? ' · Grounded in DB tool calls' : ''}
                  </span>
                  <span className="font-mono tabular-nums">{formatTimeShort(msg.at)}</span>
                </div>
                <div
                  className={`rounded-md px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-slate-100 text-slate-900'
                      : msg.role === 'error'
                      ? 'border border-red-200 bg-red-50 text-red-800'
                      : 'border border-slate-200 bg-white text-slate-900'
                  }`}
                >
                  {msg.text}
                </div>

                {msg.delay_classification && (
                  <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900">
                    <strong>Recorded Delay Classification:</strong> {msg.delay_classification.category} ({msg.delay_classification.severity}) — {msg.delay_classification.summary}
                  </div>
                )}

                {msg.tool_calls && msg.tool_calls.length > 0 && (
                  <details className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
                    <summary className="cursor-pointer font-medium text-slate-700">
                      Inspect {msg.tool_calls.length} executed tool calls
                    </summary>
                    <div className="mt-2 space-y-2">
                      {msg.tool_calls.map((tc, i) => (
                        <div key={i} className="rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-200">
                          <div className="text-emerald-400">
                            {tc.name}({JSON.stringify(tc.arguments)})
                          </div>
                          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-[10px] text-slate-300">
                            {JSON.stringify(tc.result, null, 2)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            ))
          )}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askSupport();
          }}
          className="flex gap-2 border-t border-slate-200 p-4"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask where an order is or why it is delayed..."
            className="h-9 flex-1 rounded-md border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-red-600 px-4 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Ask Support
          </button>
        </form>
      </div>

      {/* Ops Delay Reason Analytics */}
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">Ops Delay Classification</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Automatically populated when AI support investigates delayed orders.
          </p>

          <div className="mt-4 divide-y divide-slate-100">
            {data.delays.counts.length === 0 ? (
              <div className="py-4 text-xs text-slate-500">
                No delay reasons classified yet. Click &ldquo;Why is it late?&rdquo; on any order.
              </div>
            ) : (
              data.delays.counts.map((item) => (
                <div key={item.category} className="flex items-center justify-between py-2 text-xs">
                  <span className="font-mono text-slate-700">{item.category}</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">{item.count}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">Recent Classified Orders</h3>
          <div className="mt-3 space-y-3">
            {data.delays.classifications.length === 0 ? (
              <div className="text-xs text-slate-500">Classified incidents will appear here.</div>
            ) : (
              data.delays.classifications.map((cls, i) => (
                <div key={i} className="border-b border-slate-100 pb-2.5 text-xs last:border-0 last:pb-0">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-900">{cls.order_id}</span>
                    <span className="font-mono text-[10px] text-amber-700">{cls.severity}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-600">{cls.category}</div>
                  <div className="mt-0.5 text-slate-500">{cls.summary}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
