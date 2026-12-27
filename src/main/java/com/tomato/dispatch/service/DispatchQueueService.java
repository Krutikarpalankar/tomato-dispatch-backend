package com.tomato.dispatch.service;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.util.Set;

/**
 * Task 3: Reliable asynchronous dispatch queue backed by Redis Sorted Set (delayed retries)
 * and Dead-Letter Queue (DLQ). Dispatch NEVER runs inside the HTTP request thread.
 */
@Service
public class DispatchQueueService {
    private static final String DELAYED_QUEUE_KEY = "dispatch:delayed";
    private static final String DLQ_KEY = "dispatch:dlq";

    private final StringRedisTemplate redis;
    private final DispatchService dispatchService;

    public DispatchQueueService(StringRedisTemplate redis, DispatchService dispatchService) {
        this.redis = redis;
        this.dispatchService = dispatchService;
    }

    public void enqueue(String orderId, long delayMs, int attempt) {
        String payload = orderId + "|" + attempt;
        long runAtMs = System.currentTimeMillis() + Math.max(0, delayMs);
        redis.opsForZSet().add(DELAYED_QUEUE_KEY, payload, runAtMs);
    }

    public void moveToDlq(String orderId, String reason) {
        redis.opsForList().leftPush(DLQ_KEY, orderId + "|" + reason + "|" + System.currentTimeMillis());
    }

    /** Background worker polling due jobs every 250ms. */
    @Scheduled(fixedDelay = 250)
    public void pollJobs() {
        long now = System.currentTimeMillis();
        Set<String> due = redis.opsForZSet().rangeByScore(DELAYED_QUEUE_KEY, 0, now, 0, 20);
        if (due == null || due.isEmpty()) return;

        for (String item : due) {
            // Atomic remove ensures only ONE worker instance processes this job in clustered mode
            Long removed = redis.opsForZSet().remove(DELAYED_QUEUE_KEY, item);
            if (removed == null || removed == 0) continue;

            String[] parts = item.split("\\|", 2);
            String orderId = parts[0];
            int attempt = parts.length > 1 ? Integer.parseInt(parts[1]) : 1;

            boolean dispatched = dispatchService.attemptOffer(orderId, attempt);
            if (!dispatched) {
                if (attempt >= 12) {
                    moveToDlq(orderId, "MAX_ATTEMPTS_EXHAUSTED");
                } else {
                    long backoffMs = Math.min(8000, (long) (1000 * Math.pow(1.4, attempt - 1)));
                    enqueue(orderId, backoffMs, attempt + 1);
                }
            }
        }
    }
}
