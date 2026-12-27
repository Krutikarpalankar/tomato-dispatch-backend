package com.tomato.dispatch.controller;

import com.tomato.dispatch.model.DispatchOfferEntity;
import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.model.RiderEntity;
import com.tomato.dispatch.repository.DispatchOfferRepository;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.repository.RiderRepository;
import com.tomato.dispatch.service.DispatchService;
import com.tomato.dispatch.service.EtaService;
import com.tomato.dispatch.service.RealtimeTrackingService;
import com.tomato.dispatch.service.RiderGeoService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/riders")
public class RiderController {
    private final RiderRepository riderRepo;
    private final OrderRepository orderRepo;
    private final DispatchOfferRepository offerRepo;
    private final RiderGeoService geoService;
    private final DispatchService dispatchService;
    private final EtaService etaService;
    private final RealtimeTrackingService trackingService;

    public RiderController(
            RiderRepository riderRepo,
            OrderRepository orderRepo,
            DispatchOfferRepository offerRepo,
            RiderGeoService geoService,
            DispatchService dispatchService,
            EtaService etaService,
            RealtimeTrackingService trackingService
    ) {
        this.riderRepo = riderRepo;
        this.orderRepo = orderRepo;
        this.offerRepo = offerRepo;
        this.geoService = geoService;
        this.dispatchService = dispatchService;
        this.etaService = etaService;
        this.trackingService = trackingService;
    }

    @PostMapping("/{id}/location")
    public Map<String, Object> updateLocation(@PathVariable String id, @Valid @RequestBody LocationPing ping) {
        RiderEntity rider = riderRepo.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "RIDER_NOT_FOUND"));
        rider.setLastLat(ping.lat());
        rider.setLastLng(ping.lng());
        if (ping.speed_kmh() != null) rider.setSpeedKmh(ping.speed_kmh());
        rider.setLastPingAt(Instant.now());
        rider.setStatus(rider.getActiveOrders() > 0 ? "busy" : "available");
        riderRepo.save(rider);

        // High-frequency write to Redis GEO + ZSET heartbeat
        geoService.updateLocation(id, ping.lat(), ping.lng());

        // Emit live location & updated ETA to SSE subscribers for active orders
        List<OrderEntity> active = orderRepo.findByAssignedRiderIdAndStatusIn(
                id, List.of(OrderStatus.READY, OrderStatus.PICKED_UP));
        for (OrderEntity order : active) {
            EtaService.EtaResult eta = etaService.calculate(order, rider);
            order.setPickupEtaMin(eta.pickupEtaMin());
            order.setDeliveryEtaMin(eta.totalEtaMin());
            orderRepo.save(order);
            trackingService.emit(order.getId(), "location", Map.of(
                    "order_id", order.getId(),
                    "rider_id", id,
                    "lat", ping.lat(),
                    "lng", ping.lng(),
                    "eta", eta
            ));
        }

        return Map.of("rider_id", id, "status", rider.getStatus(), "last_ping_at", rider.getLastPingAt().toString());
    }

    /** Exact Round 2 Test Hook: GET /api/riders/:id/offers */
    @GetMapping("/{id}/offers")
    public Map<String, Object> getOffers(@PathVariable String id) {
        List<DispatchOfferEntity> pending = offerRepo.findByRiderIdAndStatusAndExpiresAtAfter(id, "PENDING", Instant.now());
        List<Map<String, Object>> out = pending.stream()
                .map(o -> Map.<String, Object>of(
                        "offer_id", o.getOfferId(),
                        "order_id", o.getOrderId(),
                        "expires_at", o.getExpiresAt().toString()
                ))
                .toList();
        return Map.of("offers", out);
    }

    @PostMapping("/{id}/offers/{offerId}/accept")
    public Map<String, Object> acceptOffer(@PathVariable String id, @PathVariable String offerId) {
        return dispatchService.acceptOffer(id, offerId);
    }

    @PostMapping("/{id}/offers/{offerId}/decline")
    public Map<String, Object> declineOffer(@PathVariable String id, @PathVariable String offerId) {
        dispatchService.declineOffer(id, offerId);
        return Map.of("declined", true, "offer_id", offerId);
    }

    public record LocationPing(double lat, double lng, Double speed_kmh) {}
}
