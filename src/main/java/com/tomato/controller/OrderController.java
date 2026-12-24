
package com.tomato.controller;

import com.tomato.dto.OrderRequest;
import com.tomato.dto.OrderStatusRequest;
import com.tomato.entity.Order;
import com.tomato.service.OrderService;
import com.tomato.service.OrderTrackingService;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/orders")
public class OrderController {

    private final OrderService orderService;
    private final OrderTrackingService trackingService;

    public OrderController(
            OrderService orderService,
            OrderTrackingService trackingService) {
        this.orderService = orderService;
        this.trackingService = trackingService;
    }

    @PostMapping
    public Order createOrder(
            @RequestHeader("Idempotency-Key") String key,
            @RequestBody OrderRequest request) {
        return orderService.createOrder(request, key);
    }

    @GetMapping("/{id}")
    public Order getOrder(@PathVariable Long id) {
        return orderService.getOrder(id);
    }

    @PostMapping("/{id}/status")
    public Order updateStatus(
            @PathVariable Long id,
            @RequestBody OrderStatusRequest request) {
        return orderService.updateStatus(id, request.getStatus());
    }

    @GetMapping(value = "/{id}/track",
        produces = MediaType.TEXT_EVENT_STREAM_VALUE)
public SseEmitter trackOrder(@PathVariable Long id) {

    Order order = orderService.getOrder(id);

    return trackingService.subscribe(id, order);
}
}
