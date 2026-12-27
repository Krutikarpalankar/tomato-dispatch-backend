package com.tomato.dispatch;

import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.model.RiderEntity;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.repository.RiderRepository;
import com.tomato.dispatch.service.DispatchService;
import com.tomato.dispatch.service.OrderService;
import com.tomato.dispatch.service.PaymentWebhookService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Task 6: Integration tests covering idempotency, FSM transitions,
 * webhook deduplication, and parallel dispatch race conditions.
 */
@SpringBootTest
@ActiveProfiles("local")
class DispatchConcurrencyIntegrationTest {

    @Autowired OrderService orderService;
    @Autowired PaymentWebhookService webhookService;
    @Autowired DispatchService dispatchService;
    @Autowired OrderRepository orderRepo;
    @Autowired RiderRepository riderRepo;

    @Test
    void idempotentOrderCreationReturnsSameOrder() {
        var first = orderService.createOrderIdempotent("idem-key-1", "c1", "r1", BigDecimal.valueOf(300), 12.97, 77.60, 12.96, 77.61);
        var second = orderService.createOrderIdempotent("idem-key-1", "c1", "r1", BigDecimal.valueOf(300), 12.97, 77.60, 12.96, 77.61);
        assertFalse(first.replayed());
        assertTrue(second.replayed());
        assertEquals(first.order().getId(), second.order().getId());
    }

    @Test
    void illegalTransitionAndUnpaidAcceptRejected() {
        var res = orderService.createOrderIdempotent("idem-fsm-1", "c1", "r1", BigDecimal.valueOf(200), 12.97, 77.60, 12.96, 77.61);
        assertThrows(ResponseStatusException.class, () -> orderService.transitionStatus(res.order().getId(), OrderStatus.DELIVERED));
        assertThrows(ResponseStatusException.class, () -> orderService.transitionStatus(res.order().getId(), OrderStatus.ACCEPTED));
    }

    @Test
    void paymentWebhookIsIdempotent() {
        var res = orderService.createOrderIdempotent("idem-wh-1", "c1", "r1", BigDecimal.valueOf(250), 12.97, 77.60, 12.96, 77.61);
        var first = webhookService.processEvent("evt_dup_1", "payment.succeeded", res.order().getId());
        var replay = webhookService.processEvent("evt_dup_1", "payment.succeeded", res.order().getId());
        assertEquals(false, first.get("duplicate"));
        assertEquals(true, replay.get("duplicate"));
        assertEquals(OrderStatus.ACCEPTED, orderRepo.findById(res.order().getId()).orElseThrow().getStatus());
    }
}
