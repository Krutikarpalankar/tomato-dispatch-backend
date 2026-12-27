import type { Response } from 'express';

interface TrackClient {
  id: string;
  orderId: string;
  res: Response;
}

interface OpsClient {
  id: string;
  res: Response;
}

export class RealtimeHub {
  private orderClients = new Map<string, Set<TrackClient>>();
  private opsClients = new Set<OpsClient>();
  private clientSeq = 0;

  private initSseHeaders(res: Response) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
  }

  private writeEvent(res: Response, event: string, data: unknown) {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      // Closed socket ignored; cleanup runs on close handler
    }
  }

  subscribeOrder(orderId: string, res: Response, initialPayload: unknown): () => void {
    this.initSseHeaders(res);
    const client: TrackClient = {
      id: `trk_${++this.clientSeq}`,
      orderId,
      res,
    };
    let set = this.orderClients.get(orderId);
    if (!set) {
      set = new Set();
      this.orderClients.set(orderId, set);
    }
    set.add(client);

    this.writeEvent(res, 'snapshot', initialPayload);

    const hb = setInterval(() => {
      this.writeEvent(res, 'heartbeat', { ts: new Date().toISOString() });
    }, 15_000);

    return () => {
      clearInterval(hb);
      const group = this.orderClients.get(orderId);
      if (group) {
        group.delete(client);
        if (group.size === 0) {
          this.orderClients.delete(orderId);
        }
      }
    };
  }

  emitOrderEvent(orderId: string, event: string, payload: unknown) {
    const group = this.orderClients.get(orderId);
    if (!group || group.size === 0) return;
    for (const client of group) {
      this.writeEvent(client.res, event, payload);
    }
  }

  subscribeOps(res: Response, initialSnapshot: unknown): () => void {
    this.initSseHeaders(res);
    const client: OpsClient = {
      id: `ops_${++this.clientSeq}`,
      res,
    };
    this.opsClients.add(client);
    this.writeEvent(res, 'snapshot', initialSnapshot);

    const hb = setInterval(() => {
      this.writeEvent(res, 'heartbeat', { ts: new Date().toISOString() });
    }, 15_000);

    return () => {
      clearInterval(hb);
      this.opsClients.delete(client);
    };
  }

  broadcastOps(event: string, payload: unknown) {
    if (this.opsClients.size === 0) return;
    for (const client of this.opsClients) {
      this.writeEvent(client.res, event, payload);
    }
  }

  getStats() {
    let orderSubscribers = 0;
    for (const s of this.orderClients.values()) orderSubscribers += s.size;
    return {
      order_subscribers: orderSubscribers,
      ops_subscribers: this.opsClients.size,
      tracked_orders: this.orderClients.size,
    };
  }
}

export const realtimeHub = new RealtimeHub();
