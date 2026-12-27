import { GoogleGenAI } from '@google/genai';
import { CONFIG } from './config.ts';
import { haversineKm } from './geo.ts';
import { dispatchQueue } from './queue.ts';
import { store } from './store.ts';
import { AppError, type DelayCategory } from './types.ts';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SUPPORT_TOOLS = [
  {
    type: 'function' as const,
    name: 'get_order_status',
    description:
      'Fetch the authoritative current status, payment status, items, total, timestamps, promised ETA, and assigned rider ID for an order from the database.',
    parameters: {
      type: 'object',
      properties: {
        order_id: {
          type: 'string',
          description: 'The exact order ID (for example ord_1001).',
        },
      },
      required: ['order_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_dispatch_history',
    description:
      'Inspect offer attempts (pending, accepted, declined, expired), dispatch queue metrics, city surge level, and available rider supply for an order.',
    parameters: {
      type: 'object',
      properties: {
        order_id: {
          type: 'string',
          description: 'The exact order ID.',
        },
      },
      required: ['order_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_rider_telemetry',
    description:
      'Fetch real-time rider coordinates, online/offline status, last GPS ping age in seconds, speed, capacity usage, and distance to pickup/dropoff for an order.',
    parameters: {
      type: 'object',
      properties: {
        rider_id: {
          type: 'string',
          description: 'The exact rider ID (for example rid_arjun).',
        },
        order_id: {
          type: 'string',
          description: 'Optional order ID to compute distances to pickup and dropoff.',
        },
      },
      required: ['rider_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'classify_and_record_delay',
    description:
      'Classify the root delay reason for operations analytics and attach it to the order record. Always call this when asked why an order is late or delayed.',
    parameters: {
      type: 'object',
      properties: {
        order_id: {
          type: 'string',
          description: 'The exact order ID.',
        },
        category: {
          type: 'string',
          enum: [
            'ON_TIME',
            'PAYMENT_PENDING',
            'KITCHEN_DELAY',
            'NO_RIDER_AVAILABLE',
            'OFFER_EXPIRY_CHURN',
            'RIDER_OFFLINE',
            'TRAFFIC_OR_ROUTE',
            'UNKNOWN',
          ],
          description: 'Root cause category grounded in tool evidence.',
        },
        severity: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: 'Delay severity for ops triage.',
        },
        summary: {
          type: 'string',
          description: 'Concise 1-sentence factual explanation citing real order facts.',
        },
      },
      required: ['order_id', 'category', 'severity', 'summary'],
    },
  },
];

const SYSTEM_INSTRUCTION = `You are Tomato Dispatch Support, a grounded customer support and operations assistant.
Rules:
1. ALWAYS call tools to read real order, dispatch, and rider data before answering. NEVER invent, guess, or assume an order status, rider name, ETA, distance, or delay reason.
2. When the user mentions an order ID (or one is supplied in context), call get_order_status and get_dispatch_history immediately. If a rider is assigned, also call get_rider_telemetry.
3. Whenever the user asks why an order is late, delayed, stuck, or taking long — or if the order has passed promised_at — call classify_and_record_delay with a category backed strictly by tool evidence.
4. Keep your response concise (2–4 plain sentences), friendly, and cite exact facts (order status, rider name/status if assigned, ETA minutes, last ping age, or offer attempts).
5. If an order ID is not found by get_order_status, clearly state that the order was not found rather than inventing details.`;

export interface ToolTrace {
  name: string;
  arguments: Record<string, unknown>;
  result: Record<string, unknown>;
}

function executeTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
  if (name === 'get_order_status') {
    const orderId = String(args.order_id || '').trim();
    const order = store.orders.get(orderId);
    if (!order) {
      return { found: false, order_id: orderId, message: 'Order does not exist in Tomato Dispatch store.' };
    }
    const rest = store.restaurants.get(order.restaurant_id);
    const rider = order.assigned_rider_id ? store.riders.get(order.assigned_rider_id) : null;
    const nowMs = Date.now();
    const promisedMs = new Date(order.promised_at).getTime();
    const isPastPromised = order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && nowMs > promisedMs;
    const minutesPastPromised = isPastPromised ? Math.round((nowMs - promisedMs) / 60_000) : 0;
    const ageMin = Math.round((nowMs - new Date(order.created_at).getTime()) / 60_000);

    return {
      found: true,
      id: order.id,
      status: order.status,
      payment_status: order.payment_status,
      restaurant_name: rest?.name ?? order.restaurant_id,
      items: order.items,
      total: order.total,
      surge_multiplier: order.surge_multiplier,
      assigned_rider_id: order.assigned_rider_id,
      assigned_rider_name: rider?.name ?? null,
      batch_group_id: order.batch_group_id,
      created_at: order.created_at,
      accepted_at: order.accepted_at,
      ready_at: order.ready_at,
      picked_up_at: order.picked_up_at,
      delivered_at: order.delivered_at,
      promised_at: order.promised_at,
      order_age_min: ageMin,
      is_past_promised_time: isPastPromised,
      minutes_past_promised: minutesPastPromised,
      eta: order.eta,
      recent_timeline: order.timeline.slice(-5),
    };
  }

  if (name === 'get_dispatch_history') {
    const orderId = String(args.order_id || '').trim();
    const order = store.orders.get(orderId);
    if (!order) {
      return { found: false, order_id: orderId };
    }
    const offers = store.getOffersForOrder(orderId);
    const expiredOffers = offers.filter((o) => o.status === 'EXPIRED').length;
    const declinedOffers = offers.filter((o) => o.status === 'DECLINED').length;
    const pendingOffers = offers.filter((o) => o.status === 'PENDING').length;
    const surge = store.getSurgeInfo();
    const q = dispatchQueue.getMetrics();
    const freeRiders = Array.from(store.riders.values()).filter(
      (r) => r.status !== 'offline' && r.active_order_ids.length < r.capacity
    ).length;

    return {
      found: true,
      order_id: orderId,
      dispatch_attempts: order.dispatch_attempts,
      offers_total: offers.length,
      expired_offers: expiredOffers,
      declined_offers: declinedOffers,
      pending_offers: pendingOffers,
      recent_offers: offers.slice(0, 6).map((o) => ({
        offer_id: o.offer_id,
        rider_id: o.rider_id,
        status: o.status,
        distance_km: o.distance_km,
        expires_at: o.expires_at,
      })),
      city_surge: surge,
      free_riders_available: freeRiders,
      queue_depth: q.queued,
      dlq_count: q.dlq,
    };
  }

  if (name === 'get_rider_telemetry') {
    const riderId = String(args.rider_id || '').trim();
    const rider = store.riders.get(riderId);
    if (!rider) {
      return { found: false, rider_id: riderId };
    }
    const lastPingAgeSec = Math.round((Date.now() - rider.last_ping_ms) / 1000);
    let distanceToPickupKm: number | null = null;
    let distanceToDropoffKm: number | null = null;
    if (args.order_id) {
      const order = store.orders.get(String(args.order_id));
      if (order) {
        distanceToPickupKm = Number(haversineKm({ lat: rider.lat, lng: rider.lng }, order.pickup).toFixed(2));
        distanceToDropoffKm = Number(haversineKm({ lat: rider.lat, lng: rider.lng }, order.dropoff).toFixed(2));
      }
    }
    return {
      found: true,
      rider_id: rider.id,
      name: rider.name,
      status: rider.status,
      offline_threshold_sec: Math.round(CONFIG.riderOfflineAfterMs / 1000),
      last_ping_age_sec: lastPingAgeSec,
      speed_kmh: rider.speed_kmh,
      active_orders: rider.active_order_ids.length,
      capacity: rider.capacity,
      distance_to_pickup_km: distanceToPickupKm,
      distance_to_dropoff_km: distanceToDropoffKm,
    };
  }

  if (name === 'classify_and_record_delay') {
    const orderId = String(args.order_id || '').trim();
    const category = String(args.category || 'UNKNOWN') as DelayCategory;
    const severity = (['low', 'medium', 'high'].includes(String(args.severity))
      ? String(args.severity)
      : 'medium') as 'low' | 'medium' | 'high';
    const summary = String(args.summary || 'Delay classified from real order telemetry.');
    const recorded = store.recordDelayClassification(orderId, category, severity, summary);
    if (!recorded) {
      return { recorded: false, error: `Order '${orderId}' not found.` };
    }
    return { recorded: true, order_id: orderId, classification: recorded };
  }

  return { error: `Unknown tool: ${name}` };
}

export async function askAiSupport(input: { question: string; order_id?: string }) {
  if (!process.env.GEMINI_API_KEY) {
    throw new AppError(
      503,
      'AI_KEY_MISSING',
      'GEMINI_API_KEY is not configured in server secrets. Configure it in Settings > Secrets to enable AI support.'
    );
  }

  const prompt = input.order_id
    ? `Order context: ${input.order_id}\nCustomer question: ${input.question}`
    : input.question;

  const toolCallsTrace: ToolTrace[] = [];
  let recordedClassification: {
    order_id: string;
    category: DelayCategory;
    severity: string;
    summary: string;
    classified_at: string;
  } | null = null;

  // Stateless replay with store: false preserving thought signatures & tool steps across turns
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let history: any[] = [{ type: 'user_input', content: [{ type: 'text', text: prompt }] }];
  let finalText = '';

  try {
    for (let round = 0; round < 4; round++) {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: round === 0 ? prompt : history,
        system_instruction: SYSTEM_INSTRUCTION,
        tools: SUPPORT_TOOLS,
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const steps = interaction.steps ?? [];
      const functionCalls = steps.filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> => step.type === 'function_call'
      );

      if (functionCalls.length === 0) {
        finalText = interaction.output_text?.trim() || 'I checked the dispatch records but could not produce an answer.';
        break;
      }

      const resultSteps = functionCalls.map((call) => {
        const parsedArgs =
          call.arguments && typeof call.arguments === 'object'
            ? (call.arguments as Record<string, unknown>)
            : {};
        const output = executeTool(call.name, parsedArgs);
        toolCallsTrace.push({
          name: call.name,
          arguments: parsedArgs,
          result: output,
        });
        if (call.name === 'classify_and_record_delay' && output.recorded) {
          const cls = output.classification as {
            category: DelayCategory;
            severity: string;
            summary: string;
            classified_at: string;
          };
          recordedClassification = {
            order_id: String(output.order_id),
            ...cls,
          };
        }
        return {
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(output),
        };
      });

      history = [...history, ...steps, ...resultSteps];
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Upstream Gemini API error.';
    if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
      throw new AppError(403, 'GEMINI_AUTH_ERROR', 'Gemini API rejected the key. Please check Settings > Secrets.');
    }
    if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
      throw new AppError(429, 'GEMINI_QUOTA_EXCEEDED', 'Gemini API quota reached. Please try again shortly or upgrade key tier.');
    }
    throw new AppError(502, 'GEMINI_UPSTREAM_ERROR', `Gemini support request failed: ${message}`);
  }

  return {
    answer: finalText || 'Checked live dispatch data, please refine your question with an order ID.',
    grounded: toolCallsTrace.length > 0,
    model: 'gemini-helium',
    order_id: input.order_id ?? null,
    delay_classification: recordedClassification,
    tool_calls: toolCallsTrace,
    answered_at: new Date().toISOString(),
  };
}
