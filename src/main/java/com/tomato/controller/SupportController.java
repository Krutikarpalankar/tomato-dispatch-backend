
package com.tomato.controller;

import com.tomato.entity.Order;
import com.tomato.repository.OrderRepository;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

@RestController
@RequestMapping("/api/support")
public class SupportController {

    private final OrderRepository orderRepository;

    public SupportController(OrderRepository orderRepository) {
        this.orderRepository = orderRepository;
    }

    @PostMapping("/ask")
    public Map<String, Object> ask(@RequestBody Map<String, Object> request) {

        Object orderIdValue = request.get("order_id");
        Object questionValue = request.get("question");

        if (orderIdValue == null || questionValue == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "order_id and question are required"
            );
        }

        Long orderId;

        try {
            orderId = Long.valueOf(orderIdValue.toString());
        } catch (NumberFormatException exception) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid order_id"
            );
        }

        String question = questionValue.toString();
        Order order = orderRepository.findById(orderId)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "Order not found"
                ));

        String answer;

        switch (order.getStatus()) {
            case "PLACED":
                answer = "Your order has been placed and is waiting for payment confirmation.";
                break;
            case "ACCEPTED":
                answer = "Your order has been accepted and is being prepared.";
                break;
            case "READY":
                answer = "Your order is ready and waiting for rider pickup.";
                break;
            case "PICKED_UP":
                answer = "Your rider has picked up the order. It is on the way.";
                break;
            case "DELIVERED":
                answer = "Your order has been delivered successfully.";
                break;
            case "CANCELLED":
                answer = "Your order has been cancelled.";
                break;
            default:
                answer = "Your current order status is " + order.getStatus() + ".";
        }

        return Map.of(
                "order_id", order.getId(),
                "status", order.getStatus(),
                "question", question,
                "answer", answer,
                "assigned_rider_id",
                order.getAssignedRiderId() == null
                        ? "Not assigned"
                        : order.getAssignedRiderId()
        );
    }
}
