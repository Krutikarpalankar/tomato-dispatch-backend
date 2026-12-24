package com.tomato.service;

import com.tomato.entity.DeliveryOffer;
import com.tomato.entity.Order;
import com.tomato.entity.Restaurant;
import com.tomato.entity.Rider;

import com.tomato.repository.DeliveryOfferRepository;
import com.tomato.repository.OrderRepository;
import com.tomato.repository.RestaurantRepository;

import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

@Service
public class DispatchService {

    private final OrderRepository orderRepository;
    private final RestaurantRepository restaurantRepository;
    private final DeliveryOfferRepository offerRepository;
    private final RiderService riderService;

    public DispatchService(
            OrderRepository orderRepository,
            RestaurantRepository restaurantRepository,
            DeliveryOfferRepository offerRepository,
            RiderService riderService) {

        this.orderRepository = orderRepository;
        this.restaurantRepository = restaurantRepository;
        this.offerRepository = offerRepository;
        this.riderService = riderService;
    }

    @Async
    public void dispatchOrder(Long orderId) {

        Order order = orderRepository.findById(orderId)
                .orElseThrow(() ->
                        new RuntimeException("Order not found"));

        Restaurant restaurant = restaurantRepository
                .findById(order.getRestaurantId())
                .orElseThrow(() ->
                        new RuntimeException("Restaurant not found"));

        Rider rider = riderService.findNearestRider(
                restaurant.getLatitude(),
                restaurant.getLongitude()
        );

        if (rider == null) {
            System.out.println("No available rider for order: " + orderId);
            return;
        }

        DeliveryOffer offer = new DeliveryOffer();
        offer.setOrderId(orderId);
        offer.setRiderId(rider.getId());
        offer.setStatus("PENDING");

        offerRepository.save(offer);

        System.out.println(
                "Delivery offer created for rider: " + rider.getId()
        );
    }
}