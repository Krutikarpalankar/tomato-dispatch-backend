import crypto from 'crypto';
import { CONFIG } from './config.ts';
import { store } from './store.ts';
import type { QueueJob, QueueMetrics } from './types.ts';

/**
 * Reliable asynchronous dispatch queue & background worker.
 * Never runs rider assignment synchronously inside an HTTP request.
 * Handles:
 *  - Delayed retries with exponential backoff
 *  - Priority ordering (surge & oldest READY orders first)
 *  - Dead-letter queue (DLQ) after max attempts
 *  - Automatic 30s offer expiry sweeper triggering next-rider retry
 *  - Automatic 60s rider offline sweeper removing stale entries from GeoIndex
 */
export class DispatchQueueWorker {
  private jobs: QueueJob[] = [];
  private dlq: QueueJob[] = [];
  private completedCount = 0;
  private processingCount = 0;
  private workerTimer: NodeJS.Timeout | null = null;
  private sweeperTimer: NodeJS.Timeout | null = null;
  private running = false;
  private tickBusy = false;

  start() {
    if (this.running) return;
    this.running = true;
    this.workerTimer = setInterval(() => void this.processTick(), 150);
    this.sweeperTimer = setInterval(() => this.sweepExpiriesAndOffline(), 500);
  }

  stop() {
    this.running = false;
    if (this.workerTimer) clearInterval(this.workerTimer);
    if (this.sweeperTimer) clearInterval(this.sweeperTimer);
    this.workerTimer = null;
    this.sweeperTimer = null;
  }

  reset() {
    this.jobs = [];
    this.dlq = [];
    this.completedCount = 0;
    this.processingCount = 0;
  }

  enqueue(
    orderId: string,
    reason: QueueJob['reason'],
    delayMs = 0,
    attempt = 1
  ): QueueJob | null {
    // Deduplicate active queued job for the same order
    const existing = this.jobs.find((j) => j.order_id === orderId && (j.state === 'queued' || j.state === 'processing'));
    if (existing) {
      return existing;
    }

    const order = store.orders.get(orderId);
    const priority = order ? (order.surge_multiplier > 1.2 ? 10 : 5) : 5;

    const job: QueueJob = {
      id: `job_${crypto.randomBytes(3).toString('hex')}`,
      order_id: orderId,
      reason,
      attempt,
      max_attempts: CONFIG.dispatchMaxAttempts,
      priority,
      run_at_ms: Date.now() + delayMs,
      created_at: new Date().toISOString(),
      state: 'queued',
    };
    this.jobs.push(job);
    store.incrementMetric('total_enqueued');
    if (attempt > 1 || reason === 'OFFER_EXPIRED' || reason === 'OFFER_DECLINED' || reason === 'RETRY_BACKOFF') {
      store.incrementMetric('total_retries');
    }
    return job;
  }

  private async processTick() {
    if (this.tickBusy || !this.running) return;
    this.tickBusy = true;
    try {
      const nowMs = Date.now();
      // Select up to 10 ready jobs per tick sorted by priority desc, then run_at_ms asc
      const readyJobs = this.jobs
        .filter((j) => j.state === 'queued' && j.run_at_ms <= nowMs)
        .sort((a, b) => b.priority - a.priority || a.run_at_ms - b.run_at_ms)
        .slice(0, 10);

      for (const job of readyJobs) {
        job.state = 'processing';
        this.processingCount += 1;
        try {
          await this.executeJob(job);
        } finally {
          this.processingCount = Math.max(0, this.processingCount - 1);
        }
      }

      this.jobs = this.jobs.filter((j) => j.state === 'queued' || j.state === 'processing');
    } finally {
      this.tickBusy = false;
    }
  }

  private async executeJob(job: QueueJob) {
    const order = store.orders.get(job.order_id);
    if (!order || order.status !== 'READY' || order.assigned_rider_id !== null) {
      job.state = 'done';
      this.completedCount += 1;
      return;
    }

    if (store.hasPendingOfferForOrder(order.id)) {
      job.state = 'done';
      this.completedCount += 1;
      return;
    }

    const match = store.findBestRiderForOrder(order);
    if (match) {
      const offer = await store.createOfferAtomic(
        order.id,
        match.rider.id,
        match.distanceKm,
        match.detourKm,
        match.batchedWithOrderId,
        match.radiusKm
      );
      if (offer) {
        job.state = 'done';
        this.completedCount += 1;
        return;
      }
    }

    // No rider found right now: reset attempted list once exhausted so retrying can re-check free riders
    if (job.attempt >= job.max_attempts) {
      job.state = 'dlq';
      job.last_error = `No available rider found after ${job.attempt} dispatch attempts.`;
      this.dlq.unshift(job);
      if (this.dlq.length > 100) this.dlq.length = 100;
      store.logEvent('queue', `Order ${order.id} moved to DLQ after ${job.attempt} attempts.`, order.id);
      return;
    }

    // Allow retrying previously attempted riders on next wave if everyone rejected/expired
    if (order.attempted_rider_ids.length >= Math.max(1, store.riders.size - 1)) {
      order.attempted_rider_ids = [];
    }

    const backoffMs = Math.min(8000, 1000 * Math.pow(1.4, job.attempt - 1));
    job.state = 'done';
    this.enqueue(order.id, 'RETRY_BACKOFF', backoffMs, job.attempt + 1);
  }

  /**
   * Checks two critical time-based invariants every 500ms:
   *  1. Pending offers past expires_at_ms -> EXPIRED + enqueue retry to next rider
   *  2. Riders silent > RIDER_OFFLINE_AFTER_MS -> offline + removed from GeoIndex
   */
  sweepExpiriesAndOffline(nowMs = Date.now()) {
    // 1. Offer expiry sweeper
    for (const offer of store.offers.values()) {
      if (offer.status === 'PENDING' && nowMs >= offer.expires_at_ms) {
        offer.status = 'EXPIRED';
        offer.responded_at = new Date(nowMs).toISOString();
        store.incrementMetric('offers_expired');
        const order = store.orders.get(offer.order_id);
        if (order) {
          order.timeline.push({
            at: offer.responded_at,
            type: 'offer',
            message: `Offer ${offer.offer_id} expired after ${Math.round(CONFIG.offerTtlMs / 1000)}s timeout. Automatically re-queued.`,
            actor_id: offer.rider_id,
            actor_role: 'system',
          });
          store.logEvent('expire', `Offer ${offer.offer_id} for ${order.id} expired; retrying next rider.`, order.id, offer.rider_id);
          if (order.status === 'READY' && !order.assigned_rider_id) {
            this.enqueue(order.id, 'OFFER_EXPIRED', 50, order.dispatch_attempts + 1);
          }
        }
      }
    }

    // 2. Rider 60s offline detection sweeper
    for (const rider of store.riders.values()) {
      if (rider.status !== 'offline' && nowMs - rider.last_ping_ms > CONFIG.riderOfflineAfterMs) {
        rider.status = 'offline';
        rider.speed_kmh = 0;
        store.geo.geoRemove(rider.id);
        store.logEvent('offline', `Rider ${rider.name} silent >${Math.round(CONFIG.riderOfflineAfterMs / 1000)}s — marked offline.`, undefined, rider.id);
      }
    }
  }

  getMetrics(): QueueMetrics {
    const counters = store.getCounters();
    return {
      queued: this.jobs.filter((j) => j.state === 'queued').length,
      processing: this.processingCount,
      completed: this.completedCount,
      dlq: this.dlq.length,
      worker_running: this.running,
      ...counters,
    };
  }

  getSnapshot() {
    return {
      metrics: this.getMetrics(),
      active_jobs: this.jobs.slice(0, 30),
      dlq: this.dlq.slice(0, 20),
    };
  }
}

export const dispatchQueue = new DispatchQueueWorker();
