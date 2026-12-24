
package com.tomato.entity;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDateTime;

@Entity
@Table(name = "orders")
public class Order {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long customerId;
    private Long restaurantId;

    private Long assignedRiderId;

    private BigDecimal total;

    private String status;

    @Column(unique = true)
    private String idempotencyKey;

    private LocalDateTime createdAt;

    public Order() {}

    @PrePersist
    public void beforeSave() {
        createdAt = LocalDateTime.now();
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public Long getCustomerId() { return customerId; }
    public void setCustomerId(Long customerId) {
        this.customerId = customerId;
    }

    public Long getRestaurantId() { return restaurantId; }
    public void setRestaurantId(Long restaurantId) {
        this.restaurantId = restaurantId;
    }

    public Long getAssignedRiderId() {
        return assignedRiderId;
    }

    public void setAssignedRiderId(Long assignedRiderId) {
        this.assignedRiderId = assignedRiderId;
    }

    public BigDecimal getTotal() { return total; }
    public void setTotal(BigDecimal total) { this.total = total; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public String getIdempotencyKey() { return idempotencyKey; }
    public void setIdempotencyKey(String key) {
        this.idempotencyKey = key;
    }

    public LocalDateTime getCreatedAt() { return createdAt; }
}
