
package com.tomato.service;

import com.tomato.entity.Order;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

@Service
public class OrderTrackingService {

    private final Map<Long, List<SseEmitter>> emitters =
            new ConcurrentHashMap<>();

    public SseEmitter subscribe(Long orderId, Order order) {

        SseEmitter emitter = new SseEmitter(0L);

        emitters.computeIfAbsent(
                orderId,
                key -> new CopyOnWriteArrayList<>()
        ).add(emitter);

        emitter.onCompletion(() -> remove(orderId, emitter));
        emitter.onTimeout(() -> remove(orderId, emitter));
        emitter.onError(error -> remove(orderId, emitter));

        sendToEmitter(emitter, order);

        return emitter;
    }

    public void sendUpdate(Order order) {

        List<SseEmitter> clients = emitters.get(order.getId());

        if (clients == null) {
            return;
        }

        for (SseEmitter emitter : clients) {
            sendToEmitter(emitter, order);
        }
    }

    private void sendToEmitter(SseEmitter emitter, Order order) {
        try {
            emitter.send(
                    SseEmitter.event()
                            .name("order-update")
                            .data(order)
            );
        } catch (IOException exception) {
            emitter.completeWithError(exception);
            remove(order.getId(), emitter);
        }
    }

    private void remove(Long orderId, SseEmitter emitter) {

        List<SseEmitter> clients = emitters.get(orderId);

        if (clients != null) {
            clients.remove(emitter);

            if (clients.isEmpty()) {
                emitters.remove(orderId, clients);
            }
        }
    }
}
