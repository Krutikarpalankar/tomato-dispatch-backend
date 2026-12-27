package com.tomato.dispatch.controller;

import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.service.OrderService;
import com.tomato.dispatch.service.RealtimeTrackingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.math.BigDecimal;
import java.util.*;

@RestController
@RequestMapping("/api/orders")
public class OrderController {
    private final OrderService orderService;
    private final OrderRepository orderRepo;
    private final RealtimeTrackingService trackingService;

    public OrderController(OrderService orderService, OrderRepository orderRepo, RealtimeTrackingService trackingService) {
        this.orderService = orderService;
        this.orderRepo = orderRepo;
        this.trackingService = trackingService;
    }

    @PostMapping
    public ResponseEntity<Map<String, Object>> createOrder(
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            @Valid @RequestBody CreateOrderRequest req,
            Authentication auth
    ) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "MISSING_IDEMPOTENCY_KEY");
        }
        BigDecimal subtotal = req.items().stream()
                .map(i -> BigDecimal.valueOf(i.price()).multiply(BigDecimal.valueOf(i.qty())))
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        double pLat = req.pickup() != null ? req.pickup().lat() : req.dropoff().lat() + 0.008;
        double pLng = req.pickup() != null ? req.pickup().lng() : req.dropoff().lng() + 0.008;

        OrderService.CreateResult result = orderService.createOrderIdempotent(
                idempotencyKey,
                auth != null ? auth.getName() : "cust_anon",
                req.restaurant_id(),
                subtotal,
                pLat, pLng,
                req.dropoff().lat(), req.dropoff().lng()
        );

        HttpStatus status = result.replayed() ? HttpStatus.OK : HttpStatus.CREATED;
        return ResponseEntity.status(status).body(toDto(result.order()));
    }

    @GetMapping("/{id}")
    public Map<String, Object> getOrder(@PathVariable String id) {
        OrderEntity order = orderRepo.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));
        return toDto(order);
    }

    @PostMapping("/{id}/status")
    public Map<String, Object> updateStatus(@PathVariable String id, @Valid @RequestBody StatusRequest req) {
        OrderEntity updated = orderService.transitionStatus(id, req.status());
        return toDto(updated);
    }

    @GetMapping(value = "/{id}/track", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter trackOrder(@PathVariable String id) {
        OrderEntity order = orderRepo.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));
        return trackingService.subscribe(id, toDto(order));
    }

    private Map<String, Object> toDto(OrderEntity o) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", o.getId());
        map.put("status", o.getStatus().name());
        map.put("payment_status", o.getPaymentStatus());
        map.put("total", o.getTotal());
        map.put("assigned_rider_id", o.getAssignedRiderId());
        map.put("pickup_eta_min", o.getPickupEtaMin());
        map.put("delivery_eta_min", o.getDeliveryEtaMin());
        map.put("updated_at", o.getUpdatedAt().toString());
        return map;
    }

    public record Coords(double lat, double lng) {}
    public record Item(String name, int qty, double price) {}
    public record CreateOrderRequest(String restaurant_id, @NotEmpty List<Item> items, Coords pickup, @NotNull Coords dropoff) {}
    public record StatusRequest(@NotNull OrderStatus status) {}
}
