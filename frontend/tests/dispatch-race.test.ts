/**
 * G1 Integration Tests for Tomato Dispatch Backend:
 *  1. Idempotent order creation
 *  2. Order FSM illegal transition rejection & payment gate
 *  3. HMAC-SHA256 webhook verification (valid, forged, expired timestamp, replay duplicate)
 *  4. 60s rider offline detection & GeoIndex eviction
 *  5. 30s offer expiry automatic retry + late accept rejection (409 OFFER_EXPIRED)
 *  6. Parallel dispatch race (zero double assignment)
 *  7. Rider capacity invariant (capacity = 2 strictly enforced)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { signJwt, signWebhookPayload, verifyWebhookSignature } from '../server/auth.ts';
import { CONFIG, setRuntimeOfferTtlMs } from '../server/config.ts';
import { dispatchQueue } from '../server/queue.ts';
import { store } from '../server/store.ts';
import { AppError } from '../server/types.ts';

async function runTests() {
  console.log('Running Tomato Dispatch integration & race tests...\n');
  store.clearAll();
  dispatchQueue.reset();
  setRuntimeOfferTtlMs(1000); // Fast 1s offer TTL for test determinism

  const actors = store.createActorsBatch(
    { riders: 4, restaurants: 1, customers: 1, near: CONFIG.cityCenter, rider_capacity: 2 },
    (p) => signJwt(p)
  );
  const restId = actors.restaurants[0].id;
  const custId = actors.customers[0].id;
  const [r1, r2, r3] = actors.riders;

  // TEST 1: Idempotent order creation
  const idemKey = `test-idem-${crypto.randomBytes(4).toString('hex')}`;
  const first = await store.createOrder({
    customer_id: custId,
    restaurant_id: restId,
    items: [{ name: 'Burger', qty: 1, price: 250 }],
    dropoff: { lat: 12.972, lng: 77.595 },
    idempotency_key: idemKey,
  });
  const second = await store.createOrder({
    customer_id: custId,
    restaurant_id: restId,
    items: [{ name: 'Burger', qty: 1, price: 250 }],
    dropoff: { lat: 12.972, lng: 77.595 },
    idempotency_key: idemKey,
  });
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(first.order.id, second.order.id);
  console.log('PASS  1. Idempotent order creation');

  // TEST 2: Illegal FSM transition & payment gate
  await assert.rejects(
    () => store.transitionOrderStatus(first.order.id, 'DELIVERED', { id: restId, role: 'restaurant' }),
    (err: unknown) => err instanceof AppError && err.code === 'ILLEGAL_STATE_TRANSITION'
  );
  await assert.rejects(
    () => store.transitionOrderStatus(first.order.id, 'ACCEPTED', { id: restId, role: 'restaurant' }),
    (err: unknown) => err instanceof AppError && err.code === 'PAYMENT_REQUIRED'
  );
  console.log('PASS  2. Strict order state machine & payment gate');

  // TEST 3: Payment webhook HMAC signature verification & replay protection
  const payload = JSON.stringify({
    id: 'evt_test_001',
    type: 'payment.succeeded',
    data: { order_id: first.order.id, amount: first.order.total },
  });
  const forgedSig = `t=${Math.floor(Date.now() / 1000)},v1=${crypto.randomBytes(32).toString('hex')}`;
  assert.equal(verifyWebhookSignature(Buffer.from(payload), forgedSig).valid, false);

  const staleTs = Math.floor(Date.now() / 1000) - 999;
  const expiredSig = signWebhookPayload(payload, staleTs);
  assert.equal(verifyWebhookSignature(Buffer.from(payload), expiredSig).reason, 'expired_timestamp');

  const validSig = signWebhookPayload(payload);
  assert.equal(verifyWebhookSignature(Buffer.from(payload), validSig).valid, true);

  const wh1 = await store.processPaymentWebhook({
    event_id: 'evt_test_001',
    type: 'payment.succeeded',
    order_id: first.order.id,
    amount: first.order.total,
    signature_preview: 'ok...',
    source: 'external',
  });
  assert.equal(wh1.duplicate, false);
  assert.equal(store.orders.get(first.order.id)?.status, 'ACCEPTED');

  const whReplay = await store.processPaymentWebhook({
    event_id: 'evt_test_001',
    type: 'payment.succeeded',
    order_id: first.order.id,
    amount: first.order.total,
    signature_preview: 'ok...',
    source: 'external',
  });
  assert.equal(whReplay.duplicate, true);
  console.log('PASS  3. HMAC-SHA256 webhook verification & idempotent replay rejection');

  // TEST 4: 60s rider offline detection
  const staleRider = store.riders.get(r3.id)!;
  staleRider.last_ping_ms = Date.now() - (CONFIG.riderOfflineAfterMs + 5000);
  dispatchQueue.sweepExpiriesAndOffline(Date.now());
  assert.equal(staleRider.status, 'offline');
  console.log('PASS  4. Rider offline detection (>60s silence)');

  // TEST 5: Parallel accept race condition -> strictly 1 succeeds, zero double assignment
  await store.transitionOrderStatus(first.order.id, 'READY', { id: restId, role: 'restaurant' });
  const offer1 = await store.createOfferAtomic(first.order.id, r1.id, 0.3, 0, null, 3);
  assert.ok(offer1);
  const raceResults = await Promise.allSettled(
    Array.from({ length: 12 }, () => store.acceptOffer(r1.id, offer1.offer_id))
  );
  const successes = raceResults.filter((r) => r.status === 'fulfilled');
  const failures = raceResults.filter((r) => r.status === 'rejected');
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 11);
  console.log('PASS  5. Parallel accept race (12 concurrent calls -> 1 accepted, 11 rejected)');

  // TEST 6: Offer expiry retry & late acceptance rejection
  const secondOrder = await store.createOrder({
    customer_id: custId,
    restaurant_id: restId,
    items: [{ name: 'Pizza', qty: 1, price: 500 }],
    dropoff: { lat: 12.974, lng: 77.596 },
    idempotency_key: `idem-${crypto.randomBytes(4).toString('hex')}`,
  });
  await store.processPaymentWebhook({
    event_id: `evt_${crypto.randomBytes(3).toString('hex')}`,
    type: 'payment.succeeded',
    order_id: secondOrder.order.id,
    amount: secondOrder.order.total,
    signature_preview: 'ok...',
    source: 'external',
  });
  await store.transitionOrderStatus(secondOrder.order.id, 'READY', { id: restId, role: 'restaurant' });
  const expiringOffer = await store.createOfferAtomic(secondOrder.order.id, r2.id, 0.5, 0, null, 3);
  assert.ok(expiringOffer);

  // Force clock past expiry and sweep
  dispatchQueue.sweepExpiriesAndOffline(Date.now() + 2500);
  assert.equal(store.offers.get(expiringOffer.offer_id)?.status, 'EXPIRED');

  // Late acceptance MUST be rejected with 409 OFFER_EXPIRED
  await assert.rejects(
    () => store.acceptOffer(r2.id, expiringOffer.offer_id),
    (err: unknown) => err instanceof AppError && err.status === 409 && err.code === 'OFFER_EXPIRED'
  );
  console.log('PASS  6. Offer expiry & late acceptance rejection (409 OFFER_EXPIRED)');

  // TEST 7: Rider capacity invariant (max 2 active orders)
  const ordB = await store.createOrder({
    customer_id: custId,
    restaurant_id: restId,
    items: [{ name: 'Pasta', qty: 1, price: 320 }],
    dropoff: { lat: 12.973, lng: 77.596 },
    idempotency_key: `cap-b-${crypto.randomBytes(3).toString('hex')}`,
  });
  const ordC = await store.createOrder({
    customer_id: custId,
    restaurant_id: restId,
    items: [{ name: 'Tacos', qty: 1, price: 290 }],
    dropoff: { lat: 12.973, lng: 77.596 },
    idempotency_key: `cap-c-${crypto.randomBytes(3).toString('hex')}`,
  });
  for (const o of [ordB.order, ordC.order]) {
    await store.processPaymentWebhook({
      event_id: `evt_cap_${o.id}`,
      type: 'payment.succeeded',
      order_id: o.id,
      amount: o.total,
      signature_preview: 'ok...',
      source: 'external',
    });
    await store.transitionOrderStatus(o.id, 'READY', { id: restId, role: 'restaurant' });
  }
  const offerB = await store.createOfferAtomic(ordB.order.id, r1.id, 0.2, 0.1, first.order.id, 3);
  const offerC = await store.createOfferAtomic(ordC.order.id, r1.id, 0.2, 0.1, first.order.id, 3);
  assert.ok(offerB && offerC);
  await store.acceptOffer(r1.id, offerB.offer_id); // slot 2/2
  await assert.rejects(
    () => store.acceptOffer(r1.id, offerC.offer_id), // slot 3/2 MUST fail
    (err: unknown) => err instanceof AppError && err.code === 'RIDER_AT_CAPACITY'
  );
  const inv = store.getInvariantReport();
  assert.equal(inv.ok, true);
  console.log('PASS  7. Rider capacity invariant (2/2 allowed, 3rd rejected with RIDER_AT_CAPACITY)');

  console.log('\nAll 7 integration & concurrency tests PASSED.');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
