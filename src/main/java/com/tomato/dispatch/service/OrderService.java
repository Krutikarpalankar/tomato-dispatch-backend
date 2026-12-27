package com.tomato.dispatch.service;

import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.model.RiderEntity;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.repository.RiderRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Service
public class OrderService {
    private final OrderRepository orderRepo;
    private final RiderRepository riderRepo;
    private final DispatchQueueService queueService;
    private final EtaService etaService;
    private final RealtimeTrackingService trackingService;

    public OrderService(
            OrderRepository orderRepo,
            RiderRepository riderRepo,
            DispatchQueueService queueService,
            EtaService etaService,
            RealtimeTrackingService trackingService
    ) {
        this.orderRepo = orderRepo;
        this.riderRepo = riderRepo;
        this.queueService = queueService;
        this.etaService = etaService;
        this.trackingService = trackingService;
    }

    @Transactional
    public CreateResult createOrderIdempotent(
            String idempotencyKey,
            String customerId,
            String restaurantId,
            BigDecimal subtotal,
            double pickupLat,
            double pickupLng,
            double dropoffLat,
            double dropoffLng
    ) {
        Optional<OrderEntity> existing = orderRepo.findByIdempotencyKey(idempotencyKey);
        if (existing.isPresent()) {
            return new CreateResult(existing.get(), true);
        }

        OrderEntity order = new OrderEntity();
        order.setId("ord_" + UUID.randomUUID().toString().substring(0, 8));
        order.setCustomerId(customerId);
        order.setRestaurantId(restaurantId);
        order.setStatus(OrderStatus.PLACED);
        order.setPaymentStatus("PENDING");
        order.setSubtotal(subtotal);
        order.setDeliveryFee(BigDecimal.valueOf(35));
        order.setTotal(subtotal.add(order.getDeliveryFee()));
        order.setPickupLat(pickupLat);
        order.setPickupLng(pickupLng);
        order.setDropoffLat(dropoffLat);
        order.setDropoffLng(dropoffLng);
        order.setIdempotencyKey(idempotencyKey);
        order.setPromisedAt(Instant.now().plusSeconds(28 * 60));

        EtaService.EtaResult eta = etaService.calculate(order, null);
        order.setPickupEtaMin(eta.pickupEtaMin());
        order.setDeliveryEtaMin(eta.totalEtaMin());
        return new CreateResult(orderRepo.save(order), false);
    }

    @Transactional
    public OrderEntity transitionStatus(String orderId, OrderStatus nextStatus) {
        OrderEntity order = orderRepo.findByIdForUpdate(orderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));

        if (order.getStatus() == nextStatus) return order;
        if (!order.getStatus().canTransitionTo(nextStatus)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "ILLEGAL_STATE_TRANSITION");
        }
        if (nextStatus == OrderStatus.ACCEPTED && !"PAID".equals(order.getPaymentStatus())) {
            throw new ResponseStatusException(HttpStatus.PAYMENT_REQUIRED, "PAYMENT_REQUIRED");
        }
        if (nextStatus == OrderStatus.PICKED_UP && order.getAssignedRiderId() == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "NO_RIDER_ASSIGNED");
        }

        order.setStatus(nextStatus);
        order.setUpdatedAt(Instant.now());

        if ((nextStatus == OrderStatus.DELIVERED || nextStatus == OrderStatus.CANCELLED) && order.getAssignedRiderId() != null) {
            riderRepo.findByIdForUpdate(order.getAssignedRiderId()).ifPresent(r -> {
                r.setActiveOrders(Math.max(0, r.getActiveOrders() - 1));
                if (!"offline".equals(r.getStatus())) {
                    r.setStatus(r.getActiveOrders() > 0 ? "busy" : "available");
                }
                riderRepo.save(r);
            });
        }

        OrderEntity saved = orderRepo.save(order);
        trackingService.emit(saved.getId(), "status", Map.of(
                "order_id", saved.getId(),
                "status", saved.getStatus().name(),
                "updated_at", saved.getUpdatedAt().toString()
        ));

        // Async queue dispatch — NEVER inside the HTTP request thread
        if (nextStatus == OrderStatus.READY && saved.getAssignedRiderId() == null) {
            queueService.enqueue(saved.getId(), 50, 1);
        }
        return saved;
    }

    public record CreateResult(OrderEntity order, boolean replayed) {}
}
