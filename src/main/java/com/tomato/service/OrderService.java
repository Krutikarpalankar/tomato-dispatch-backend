
package com.tomato.service;

import com.tomato.entity.Order;
import com.tomato.entity.Rider;
import com.tomato.dto.OrderRequest;
import com.tomato.repository.OrderRepository;
import com.tomato.repository.RiderRepository;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.Set;

@Service
public class OrderService {

    private final OrderRepository orderRepository;
    private final RiderRepository riderRepository;
    private final OrderTrackingService trackingService;

    public OrderService(
            OrderRepository orderRepository,
            RiderRepository riderRepository,
            OrderTrackingService trackingService) {

        this.orderRepository = orderRepository;
        this.riderRepository = riderRepository;
        this.trackingService = trackingService;
    }

    public Order createOrder(OrderRequest request, String key) {

        if (key == null || key.isBlank()) {
            throw new IllegalArgumentException(
                    "Idempotency-Key is required");
        }

        if (request.getCustomerId() == null ||
            request.getRestaurantId() == null ||
            request.getTotal() == null ||
            request.getTotal().compareTo(BigDecimal.ZERO) <= 0) {

            throw new IllegalArgumentException("Invalid order details");
        }

        return orderRepository.findByIdempotencyKey(key)
                .orElseGet(() -> {
                    Order order = new Order();
                    order.setCustomerId(request.getCustomerId());
                    order.setRestaurantId(request.getRestaurantId());
                    order.setTotal(request.getTotal());
                    order.setStatus("PLACED");
                    order.setIdempotencyKey(key);

                    Order savedOrder = orderRepository.save(order);
                    trackingService.sendUpdate(savedOrder);

                    return savedOrder;
                });
    }

    public Order getOrder(Long id) {
        return orderRepository.findById(id)
                .orElseThrow(() ->
                        new RuntimeException("Order not found"));
    }

    @Transactional
    public Order updateStatus(Long id, String newStatus) {

        Order order = orderRepository.findByIdForUpdate(id)
                .orElseThrow(() ->
                        new RuntimeException("Order not found"));

        Set<String> allowed = Set.of(
                "PLACED", "ACCEPTED", "READY",
                "PICKED_UP", "DELIVERED", "CANCELLED"
        );

        if (newStatus == null || !allowed.contains(newStatus)) {
            throw new IllegalArgumentException("Invalid order status");
        }

        String current = order.getStatus();

        // Repeated status requests are idempotent.
        if (current.equals(newStatus)) {
            return order;
        }

        boolean valid =
                (current.equals("PLACED") &&
                        (newStatus.equals("ACCEPTED") ||
                         newStatus.equals("CANCELLED"))) ||
                (current.equals("ACCEPTED") &&
                        (newStatus.equals("READY") ||
                         newStatus.equals("CANCELLED"))) ||
                (current.equals("READY") &&
                        newStatus.equals("PICKED_UP")) ||
                (current.equals("PICKED_UP") &&
                        newStatus.equals("DELIVERED"));

        if (!valid) {
            throw new IllegalArgumentException(
                    "Invalid transition: " + current + " to " + newStatus);
        }

        // Release rider capacity on delivery or cancellation.
        if (newStatus.equals("DELIVERED") ||
            newStatus.equals("CANCELLED")) {

            Long riderId = order.getAssignedRiderId();

            if (riderId != null) {
                Rider rider = riderRepository.findByIdForUpdate(riderId)
                        .orElseThrow(() ->
                                new RuntimeException("Assigned rider not found"));

                int activeOrders = Math.max(0, rider.getActiveOrders() - 1);

                rider.setActiveOrders(activeOrders);
                rider.setAvailable(activeOrders < rider.getCapacity());

                riderRepository.save(rider);
            }
        }

        order.setStatus(newStatus);

        Order updatedOrder = orderRepository.save(order);

        trackingService.sendUpdate(updatedOrder);

        return updatedOrder;
    }
}
