package com.tomato.dispatch.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "processed_webhooks")
public class ProcessedWebhookEntity {
    @Id
    @Column(name = "event_id", length = 128)
    private String eventId;

    @Column(name = "order_id", nullable = false, length = 64)
    private String orderId;

    @Column(name = "event_type", nullable = false, length = 64)
    private String eventType;

    @Column(name = "received_at", nullable = false)
    private Instant receivedAt = Instant.now();

    public ProcessedWebhookEntity() {}
    public ProcessedWebhookEntity(String eventId, String orderId, String eventType) {
        this.eventId = eventId;
        this.orderId = orderId;
        this.eventType = eventType;
        this.receivedAt = Instant.now();
    }

    public String getEventId() { return eventId; }
    public String getOrderId() { return orderId; }
    public String getEventType() { return eventType; }
    public Instant getReceivedAt() { return receivedAt; }
}
