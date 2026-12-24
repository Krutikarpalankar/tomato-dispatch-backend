
package com.tomato.entity;

import jakarta.persistence.*;
import java.time.LocalDateTime;
@Entity
@Table(name = "riders")
public class Rider {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private String name;

    private double latitude;

    private double longitude;

    private int capacity = 2;

    private int activeOrders = 0;

    private boolean available = true;
    private LocalDateTime locationUpdatedAt;
    public Rider() {
    }

    public Long getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public double getLatitude() {
        return latitude;
    }

    public void setLatitude(double latitude) {
        this.latitude = latitude;
    }

    public double getLongitude() {
        return longitude;
    }

    public void setLongitude(double longitude) {
        this.longitude = longitude;
    }

    public int getCapacity() {
        return capacity;
    }

    public void setCapacity(int capacity) {
        this.capacity = capacity;
    }

    public int getActiveOrders() {
        return activeOrders;
    }

    public void setActiveOrders(int activeOrders) {
        this.activeOrders = activeOrders;
    }

    public boolean isAvailable() {
        return available;
    }

    public void setAvailable(boolean available) {
        this.available = available;
    }
    public LocalDateTime getLocationUpdatedAt() {
    return locationUpdatedAt;
}

public void setLocationUpdatedAt(LocalDateTime locationUpdatedAt) {
    this.locationUpdatedAt = locationUpdatedAt;
}
}
