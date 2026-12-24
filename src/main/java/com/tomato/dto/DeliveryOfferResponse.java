package com.tomato.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public class DeliveryOfferResponse {

    @JsonProperty("offer_id")
    private Long offerId;

    @JsonProperty("order_id")
    private Long orderId;

    public DeliveryOfferResponse(Long offerId, Long orderId) {
        this.offerId = offerId;
        this.orderId = orderId;
    }

    public Long getOfferId() {
        return offerId;
    }

    public Long getOrderId() {
        return orderId;
    }
}