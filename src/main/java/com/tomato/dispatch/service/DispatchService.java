package com.tomato.dispatch.service;

import com.tomato.dispatch.config.AppProperties;
import com.tomato.dispatch.model.DispatchOfferEntity;
import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import com.tomato.dispatch.model.RiderEntity;
import com.tomato.dispatch.repository.DispatchOfferRepository;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.repository.RiderRepository;
import org.springframework.context.annotation.Lazy;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.*;

/**
 * Task 1: Automatic offer expiry (30s) & retry + atomic dual-lock acceptance.
 * Prevents double assignment and capacity overflow using MySQL SELECT ... FOR UPDATE locks.
 */
@Service
public class DispatchService {
    private final OrderRepository orderRepo;
    private final RiderRepository riderRepo;
    private final DispatchOfferRepository offerRepo;
    private final RiderGeoService geoService;
    private final EtaService etaService;
    private final RealtimeTrackingService trackingService;
    private final AppProperties props;
    private final DispatchQueueService queueService;

    public DispatchService(
            OrderRepository orderRepo,
            RiderRepository riderRepo,
            DispatchOfferRepository offerRepo,
            RiderGeoService geoService,
            EtaService etaService,
            RealtimeTrackingService trackingService,
            AppProperties props,
            @Lazy DispatchQueueService queueService
    ) {
        this.orderRepo = orderRepo;
        this.riderRepo = riderRepo;
        this.offerRepo = offerRepo;
        this.geoService = geoService;
        this.etaService = etaService;
        this.trackingService = trackingService;
        this.props = props;
        this.queueService = queueService;
    }

    @Transactional
    public boolean attemptOffer(String orderId, int attempt) {
        Optional<OrderEntity> optOrder = orderRepo.findByIdForUpdate(orderId);
        if (optOrder.isEmpty()) return true;
        OrderEntity order = optOrder.get();

        if (order.getStatus() != OrderStatus.READY || order.getAssignedRiderId() != null) {
            return true; // already assigned or cancelled
        }
        if (offerRepo.existsByOrderIdAndStatusAndExpiresAtAfter(orderId, "PENDING", Instant.now())) {
            return true; // active offer already awaiting response
        }

        Set<String> attempted = new HashSet<>();
        if (order.getAttemptedRiderIds() != null && !order.getAttemptedRiderIds().isBlank()) {
            attempted.addAll(Arrays.asList(order.getAttemptedRiderIds().split(",")));
        }

        for (double radiusKm : props.getDispatch().getRadiiKm()) {
            List<RiderGeoService.NearbyRider> nearby = geoService.findNearestRiders(
                    order.getPickupLat(), order.getPickupLng(), radiusKm, 25);

            for (RiderGeoService.NearbyRider candidate : nearby) {
                if (attempted.contains(candidate.riderId())) continue;
                Optional<RiderEntity> optRider = riderRepo.findById(candidate.riderId());
                if (optRider.isEmpty()) continue;
                RiderEntity rider = optRider.get();
                if ("offline".equals(rider.getStatus()) || rider.getActiveOrders() >= rider.getCapacity()) {
                    continue;
                }

                DispatchOfferEntity offer = new DispatchOfferEntity();
                offer.setOfferId("ofr_" + UUID.randomUUID().toString().substring(0, 8));
                offer.setOrderId(order.getId());
                offer.setRiderId(rider.getId());
                offer.setStatus("PENDING");
                offer.setDistanceKm(Math.round(candidate.distanceKm() * 100.0) / 100.0);
                offer.setAttemptNumber(attempt);
                offer.setRadiusKm(radiusKm);
                offer.setCreatedAt(Instant.now());
                offer.setExpiresAt(Instant.now().plusMillis(props.getDispatch().getOfferTtlMs()));
                offerRepo.save(offer);

                attempted.add(rider.getId());
                order.setDispatchAttempts(order.getDispatchAttempts() + 1);
                order.setAttemptedRiderIds(String.join(",", attempted));
                orderRepo.save(order);

                trackingService.emit(order.getId(), "offer", Map.of(
                        "offer_id", offer.getOfferId(),
                        "rider_id", rider.getId(),
                        "status", "PENDING",
                        "expires_at", offer.getExpiresAt().toString()
                ));
                return true;
            }
        }
        return false; // queue will retry with backoff
    }

    /**
     * Atomic offer acceptance: locks Order row first, then Rider row (consistent ordering prevents deadlocks).
     * Rejects late acceptance after 30s timeout with 409 OFFER_EXPIRED.
     */
    @Transactional
    public Map<String, Object> acceptOffer(String riderId, String offerId) {
        DispatchOfferEntity offer = offerRepo.findById(offerId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "OFFER_NOT_FOUND"));

        if (!offer.getRiderId().equals(riderId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "OFFER_WRONG_RIDER");
        }

        // Deterministic lock order: Order -> Rider
        OrderEntity order = orderRepo.findByIdForUpdate(offer.getOrderId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND"));
        RiderEntity rider = riderRepo.findByIdForUpdate(riderId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "RIDER_NOT_FOUND"));

        Instant now = Instant.now();
        if ("EXPIRED".equals(offer.getStatus()) || now.isAfter(offer.getExpiresAt())) {
            offer.setStatus("EXPIRED");
            offer.setRespondedAt(now);
            offerRepo.save(offer);
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OFFER_EXPIRED");
        }
        if (!"PENDING".equals(offer.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OFFER_NO_LONGER_AVAILABLE");
        }
        if (order.getAssignedRiderId() != null) {
            offer.setStatus("SUPERSEDED");
            offer.setRespondedAt(now);
            offerRepo.save(offer);
            throw new ResponseStatusException(HttpStatus.CONFLICT, "ORDER_ALREADY_ASSIGNED");
        }
        if (rider.getActiveOrders() >= rider.getCapacity()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "RIDER_AT_CAPACITY");
        }

        offer.setStatus("ACCEPTED");
        offer.setRespondedAt(now);
        offerRepo.save(offer);

        // Supersede any other pending offers for the same order
        for (DispatchOfferEntity other : offerRepo.findByOrderIdAndStatus(order.getId(), "PENDING")) {
            if (!other.getOfferId().equals(offerId)) {
                other.setStatus("SUPERSEDED");
                other.setRespondedAt(now);
                offerRepo.save(other);
            }
        }

        order.setAssignedRiderId(rider.getId());
        rider.setActiveOrders(rider.getActiveOrders() + 1);
        rider.setStatus("busy");
        EtaService.EtaResult eta = etaService.calculate(order, rider);
        order.setPickupEtaMin(eta.pickupEtaMin());
        order.setDeliveryEtaMin(eta.totalEtaMin());
        orderRepo.save(order);
        riderRepo.save(rider);

        trackingService.emit(order.getId(), "offer", Map.of(
                "offer_id", offer.getOfferId(),
                "rider_id", rider.getId(),
                "status", "ACCEPTED",
                "eta", eta
        ));
        return Map.of("accepted", true, "order_id", order.getId(), "rider_id", rider.getId(), "eta", eta);
    }

    @Transactional
    public void declineOffer(String riderId, String offerId) {
        DispatchOfferEntity offer = offerRepo.findById(offerId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "OFFER_NOT_FOUND"));
        if (!offer.getRiderId().equals(riderId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "OFFER_WRONG_RIDER");
        }
        offer.setStatus("DECLINED");
        offer.setRespondedAt(Instant.now());
        offerRepo.save(offer);
        queueService.enqueue(offer.getOrderId(), 100, offer.getAttemptNumber() + 1);
    }

    /** Automatic 30s offer expiry sweeper running every 1 second. */
    @Scheduled(fixedDelay = 1000)
    @Transactional
    public void sweepExpiredOffers() {
        Instant now = Instant.now();
        List<DispatchOfferEntity> expired = offerRepo.findByStatusAndExpiresAtLessThanEqual("PENDING", now);
        for (DispatchOfferEntity offer : expired) {
            offer.setStatus("EXPIRED");
            offer.setRespondedAt(now);
            offerRepo.save(offer);
            orderRepo.findById(offer.getOrderId()).ifPresent(order -> {
                if (order.getStatus() == OrderStatus.READY && order.getAssignedRiderId() == null) {
                    queueService.enqueue(order.getId(), 100, order.getDispatchAttempts() + 1);
                }
            });
        }
    }
}
