
package com.tomato.service;

import com.tomato.dto.DeliveryOfferResponse;
import com.tomato.entity.DeliveryOffer;
import com.tomato.entity.Order;
import com.tomato.entity.Rider;

import com.tomato.repository.DeliveryOfferRepository;
import com.tomato.repository.OrderRepository;
import com.tomato.repository.RiderRepository;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Service
public class DeliveryOfferService {

    private final DeliveryOfferRepository offerRepository;
    private final RiderRepository riderRepository;
    private final OrderRepository orderRepository;

    public DeliveryOfferService(
            DeliveryOfferRepository offerRepository,
            RiderRepository riderRepository,
            OrderRepository orderRepository) {

        this.offerRepository = offerRepository;
        this.riderRepository = riderRepository;
        this.orderRepository = orderRepository;
    }

    public List<DeliveryOfferResponse> getOffersForRider(Long riderId) {

        List<DeliveryOffer> offers =
                offerRepository.findByRiderId(riderId);

        return offers.stream()
                .filter(offer -> "PENDING".equals(offer.getStatus()))
                .filter(offer -> offer.getExpiresAt() != null)
                .filter(offer -> offer.getExpiresAt()
                        .isAfter(LocalDateTime.now()))
                .map(offer -> new DeliveryOfferResponse(
                        offer.getId(),
                        offer.getOrderId()))
                .toList();
    }

    @Transactional
    public String acceptOffer(Long riderId, Long offerId) {

        // 1. Lock the offer.
        DeliveryOffer offer = offerRepository
                .findByIdAndRiderIdForUpdate(offerId, riderId)
                .orElseThrow(() ->
                        new RuntimeException("Offer not found"));

        if (!"PENDING".equals(offer.getStatus())) {
            throw new RuntimeException("Offer is not available");
        }

        if (offer.getExpiresAt() == null ||
                !offer.getExpiresAt().isAfter(LocalDateTime.now())) {
            throw new RuntimeException("Offer has expired");
        }

        // 2. Lock the order.
        Order order = orderRepository
                .findByIdForUpdate(offer.getOrderId())
                .orElseThrow(() ->
                        new RuntimeException("Order not found"));

        if (order.getAssignedRiderId() != null) {
            throw new RuntimeException("Order already assigned");
        }

        // 3. Lock the rider.
        Rider rider = riderRepository
                .findByIdForUpdate(riderId)
                .orElseThrow(() ->
                        new RuntimeException("Rider not found"));

        if (!rider.isAvailable() ||
                rider.getActiveOrders() >= rider.getCapacity()) {
            throw new RuntimeException("Rider capacity is full");
        }

        // 4. Assign the order.
        offer.setStatus("ACCEPTED");
        order.setAssignedRiderId(riderId);

        rider.setActiveOrders(rider.getActiveOrders() + 1);

        if (rider.getActiveOrders() >= rider.getCapacity()) {
            rider.setAvailable(false);
        }

        offerRepository.save(offer);
        orderRepository.save(order);
        riderRepository.save(rider);

        return "Offer accepted successfully";
    }
}
