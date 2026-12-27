package com.tomato.dispatch.service;

import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.model.ProcessedWebhookEntity;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.repository.ProcessedWebhookRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

@Service
public class PaymentWebhookService {
    private final ProcessedWebhookRepository webhookRepo;
    private final OrderRepository orderRepo;
    private final OrderService orderService;

    public PaymentWebhookService(
            ProcessedWebhookRepository webhookRepo,
            OrderRepository orderRepo,
            OrderService orderService
    ) {
        this.webhookRepo = webhookRepo;
        this.orderRepo = orderRepo;
        this.orderService = orderService;
    }

    @Transactional
    public Map<String, Object> processEvent(String eventId, String type, String orderId) {
        // Idempotent replay check
        if (webhookRepo.existsById(eventId)) {
            return Map.of("received", true, "duplicate", true, "event_id", eventId);
        }

        OrderEntity order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));

        webhookRepo.save(new ProcessedWebhookEntity(eventId, orderId, type));

        if ("payment.succeeded".equals(type)) {
            order.setPaymentStatus("PAID");
            orderRepo.save(order);
            if (order.getStatus() == OrderStatus.PLACED) {
                order = orderService.transitionStatus(orderId, OrderStatus.ACCEPTED);
            }
        } else if ("payment.failed".equals(type)) {
            order.setPaymentStatus("FAILED");
            orderRepo.save(order);
        }

        return Map.of(
                "received", true,
                "duplicate", false,
                "order_id", order.getId(),
                "status", order.getStatus().name()
        );
    }
}
