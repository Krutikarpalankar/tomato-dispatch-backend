package com.tomato.dispatch.service;

import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * Task 4: Realtime SSE Gateway for GET /api/orders/{id}/track.
 * Streams snapshot, status, location, eta, and offer events.
 */
@Service
public class RealtimeTrackingService {
    private final Map<String, Set<SseEmitter>> subscribers = new ConcurrentHashMap<>();

    public SseEmitter subscribe(String orderId, Object initialSnapshot) {
        SseEmitter emitter = new SseEmitter(0L); // no premature timeout
        subscribers.computeIfAbsent(orderId, k -> new CopyOnWriteArraySet<>()).add(emitter);

        Runnable cleanup = () -> {
            Set<SseEmitter> set = subscribers.get(orderId);
            if (set != null) {
                set.remove(emitter);
                if (set.isEmpty()) subscribers.remove(orderId);
            }
        };
        emitter.onCompletion(cleanup);
        emitter.onTimeout(cleanup);
        emitter.onError(e -> cleanup.run());

        sendToEmitter(emitter, "snapshot", initialSnapshot);
        return emitter;
    }

    public void emit(String orderId, String eventName, Object payload) {
        Set<SseEmitter> set = subscribers.get(orderId);
        if (set == null || set.isEmpty()) return;
        for (SseEmitter emitter : set) {
            if (!sendToEmitter(emitter, eventName, payload)) {
                set.remove(emitter);
            }
        }
    }

    private boolean sendToEmitter(SseEmitter emitter, String eventName, Object payload) {
        try {
            emitter.send(SseEmitter.event().name(eventName).data(payload));
            return true;
        } catch (IOException e) {
            emitter.completeWithError(e);
            return false;
        }
    }
}
