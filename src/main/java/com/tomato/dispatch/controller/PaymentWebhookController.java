package com.tomato.dispatch.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tomato.dispatch.security.WebhookSignatureVerifier;
import com.tomato.dispatch.service.PaymentWebhookService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/**
 * Exact contract: POST /api/payments/webhook
 * Header: X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 */
@RestController
@RequestMapping("/api/payments")
public class PaymentWebhookController {
    private final WebhookSignatureVerifier verifier;
    private final PaymentWebhookService webhookService;
    private final ObjectMapper mapper;

    public PaymentWebhookController(
            WebhookSignatureVerifier verifier,
            PaymentWebhookService webhookService,
            ObjectMapper mapper
    ) {
        this.verifier = verifier;
        this.webhookService = webhookService;
        this.mapper = mapper;
    }

    @PostMapping("/webhook")
    public Map<String, Object> handleWebhook(
            @RequestHeader(value = "X-Signature", required = false) String signatureHeader,
            @RequestBody byte[] rawBody
    ) throws Exception {
        var check = verifier.verify(rawBody, signatureHeader);
        if (!check.valid()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, check.reason());
        }
        JsonNode root = mapper.readTree(rawBody);
        String eventId = root.path("id").asText();
        String type = root.path("type").asText();
        String orderId = root.path("data").path("order_id").asText();
        return webhookService.processEvent(eventId, type, orderId);
    }
}
