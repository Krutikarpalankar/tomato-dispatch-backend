import crypto from 'crypto';

const envJwtSecret = process.env.JWT_SECRET?.trim();
const envWebhookSecret = (process.env.WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET || '').trim();

export const CONFIG = {
  port: Number(process.env.PORT) || 3000,
  jwtSecret: envJwtSecret && envJwtSecret.length >= 16 ? envJwtSecret : crypto.randomBytes(32).toString('hex'),
  jwtSecretConfigured: Boolean(envJwtSecret && envJwtSecret.length >= 16),
  jwtTtlSec: Number(process.env.JWT_TTL_SEC) || 86400 * 7,
  webhookSecret: envWebhookSecret || crypto.randomBytes(32).toString('hex'),
  webhookSecretConfigured: Boolean(envWebhookSecret),
  webhookToleranceSec: Number(process.env.WEBHOOK_TOLERANCE_SEC) || 300,
  enableEvalHooks: process.env.ENABLE_EVAL_HOOKS !== 'false',
  offerTtlMs: Math.max(500, Number(process.env.OFFER_TTL_MS) || 30_000),
  riderOfflineAfterMs: Math.max(2000, Number(process.env.RIDER_OFFLINE_AFTER_MS) || 60_000),
  dispatchMaxAttempts: Number(process.env.DISPATCH_MAX_ATTEMPTS) || 12,
  dispatchRadiiKm: [3, 6, 10, 15],
  batchDetourThresholdKm: Number(process.env.BATCH_DETOUR_THRESHOLD_KM) || 2.5,
  rateLimitWindowMs: 60_000,
  rateLimitDefaultMax: 1200,
  rateLimitLocationMax: 10000,
  cityCenter: { lat: 12.9716, lng: 77.5946 },
  databaseMode: process.env.DATABASE_URL ? 'mysql_configured' : 'in_memory_acid',
  redisMode: process.env.REDIS_URL ? 'redis_configured' : 'in_memory_geohash',
};

export function setRuntimeOfferTtlMs(ms: number) {
  CONFIG.offerTtlMs = Math.max(1000, Math.min(120_000, ms));
}
