package com.tomato.dispatch.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "dispatch_offers")
public class DispatchOfferEntity {
    @Id
    @Column(name = "offer_id", length = 64)
    private String offerId;

    @Column(name = "order_id", nullable = false, length = 64)
    private String orderId;

    @Column(name = "rider_id", nullable = false, length = 64)
    private String riderId;

    @Column(nullable = false, length = 24)
    private String status = "PENDING"; // PENDING, ACCEPTED, DECLINED, EXPIRED, SUPERSEDED

    @Column(name = "distance_km", nullable = false)
    private double distanceKm;

    @Column(name = "detour_km", nullable = false)
    private double detourKm = 0.0;

    @Column(name = "batched_with_order_id", length = 64)
    private String batchedWithOrderId;

    @Column(name = "attempt_number", nullable = false)
    private int attemptNumber;

    @Column(name = "radius_km", nullable = false)
    private double radiusKm;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Column(name = "responded_at")
    private Instant respondedAt;

    public String getOfferId() { return offerId; }
    public void setOfferId(String offerId) { this.offerId = offerId; }
    public String getOrderId() { return orderId; }
    public void setOrderId(String orderId) { this.orderId = orderId; }
    public String getRiderId() { return riderId; }
    public void setRiderId(String riderId) { this.riderId = riderId; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public double getDistanceKm() { return distanceKm; }
    public void setDistanceKm(double distanceKm) { this.distanceKm = distanceKm; }
    public double getDetourKm() { return detourKm; }
    public void setDetourKm(double detourKm) { this.detourKm = detourKm; }
    public String getBatchedWithOrderId() { return batchedWithOrderId; }
    public void setBatchedWithOrderId(String batchedWithOrderId) { this.batchedWithOrderId = batchedWithOrderId; }
    public int getAttemptNumber() { return attemptNumber; }
    public void setAttemptNumber(int attemptNumber) { this.attemptNumber = attemptNumber; }
    public double getRadiusKm() { return radiusKm; }
    public void setRadiusKm(double radiusKm) { this.radiusKm = radiusKm; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getExpiresAt() { return expiresAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }
    public Instant getRespondedAt() { return respondedAt; }
    public void setRespondedAt(Instant respondedAt) { this.respondedAt = respondedAt; }
}
