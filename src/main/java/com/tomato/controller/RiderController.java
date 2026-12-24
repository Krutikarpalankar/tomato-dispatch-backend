
package com.tomato.controller;

import com.tomato.dto.RiderLocationRequest;
import com.tomato.dto.RiderRequest;
import com.tomato.entity.Rider;
import com.tomato.service.DeliveryOfferService;
import com.tomato.service.RiderService;
import com.tomato.dto.RiderLocationRequest;
import org.springframework.web.bind.annotation.*;
import com.tomato.service.DeliveryOfferService;
import com.tomato.dto.DeliveryOfferResponse;
import java.util.Map;
import java.util.HashMap;
import java.util.List;

@RestController
@RequestMapping("/api/riders")
public class RiderController {

    private final RiderService riderService;
   private final DeliveryOfferService deliveryOfferService;
   public RiderController(
        RiderService riderService,
        DeliveryOfferService deliveryOfferService) {
    this.riderService = riderService;
    this.deliveryOfferService = deliveryOfferService;
}

    @PostMapping
    public Rider createRider(@RequestBody RiderRequest request) {
        return riderService.createRider(request);
    }

    @GetMapping
    public List<Rider> getAllRiders() {
        return riderService.getAllRiders();
    }

    @GetMapping("/{id}")
    public Rider getRider(@PathVariable Long id) {
        return riderService.getRider(id);
    }

@PostMapping("/{id}/location")
public Rider updateLocation(
        @PathVariable Long id,
        @RequestBody RiderLocationRequest request) {

    return riderService.updateLocation(id, request);
}

@GetMapping("/online")
public List<Rider> getOnlineRiders() {
    return riderService.getOnlineRiders();
}
@GetMapping("/{id}/offers")
public Map<String, Object> getOffers(@PathVariable Long id) {

    Map<String, Object> response = new HashMap<>();

    response.put(
        "offers",
        deliveryOfferService.getOffersForRider(id)
    );

    return response;
}

@PostMapping("/{id}/offers/{offerId}/accept")
public Map<String, String> acceptOffer(
        @PathVariable Long id,
        @PathVariable Long offerId) {

    String message = deliveryOfferService.acceptOffer(id, offerId);

    Map<String, String> response = new HashMap<>();
    response.put("message", message);

    return response;
}

}
