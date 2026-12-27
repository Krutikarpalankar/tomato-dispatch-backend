package com.tomato.dispatch.service;

import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.model.RiderEntity;
import org.springframework.stereotype.Service;

import java.time.Instant;

/**
 * Task 4: Dynamic ETA calculation accounting for Haversine distance,
 * urban road tortuosity factor (1.32x), rider speed, and handover time.
 */
@Service
public class EtaService {
    private static final double ROAD_FACTOR = 1.32;
    private static final double DEFAULT_SPEED_KMH = 22.0;

    public EtaResult calculate(OrderEntity order, RiderEntity rider) {
        double speed = (rider != null && rider.getSpeedKmh() != null && rider.getSpeedKmh() >= 8.0)
                ? rider.getSpeedKmh()
                : DEFAULT_SPEED_KMH;
        double dropoffKm = haversineKm(order.getPickupLat(), order.getPickupLng(), order.getDropoffLat(), order.getDropoffLng()) * ROAD_FACTOR;

        if (order.getStatus() == OrderStatus.DELIVERED) {
            return new EtaResult(0, 0, 0.0, Instant.now().toString());
        }

        int pickupEta = 0;
        double totalMin;
        if (order.getStatus() == OrderStatus.PICKED_UP && rider != null && rider.getLastLat() != null) {
            double remainingKm = haversineKm(rider.getLastLat(), rider.getLastLng(), order.getDropoffLat(), order.getDropoffLng()) * ROAD_FACTOR;
            totalMin = Math.max(1, (remainingKm / speed) * 60.0 + 0.5);
            dropoffKm = remainingKm;
        } else if (rider != null && rider.getLastLat() != null) {
            double toPickupKm = haversineKm(rider.getLastLat(), rider.getLastLng(), order.getPickupLat(), order.getPickupLng()) * ROAD_FACTOR;
            pickupEta = (int) Math.max(1, Math.round((toPickupKm / speed) * 60.0));
            totalMin = pickupEta + 1.5 + (dropoffKm / speed) * 60.0;
        } else {
            pickupEta = order.getStatus() == OrderStatus.READY ? 4 : 8;
            totalMin = pickupEta + 2.0 + (dropoffKm / speed) * 60.0;
        }

        int roundedTotal = Math.max(1, (int) Math.round(totalMin));
        return new EtaResult(pickupEta, roundedTotal, Math.round(dropoffKm * 100.0) / 100.0,
                Instant.now().plusSeconds(roundedTotal * 60L).toString());
    }

    public static double haversineKm(double lat1, double lng1, double lat2, double lng2) {
        double r = 6371.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * r * Math.asin(Math.min(1.0, Math.sqrt(a)));
    }

    public record EtaResult(int pickupEtaMin, int totalEtaMin, double distanceKm, String estimatedArrivalIso) {}
}
