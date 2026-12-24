
package com.tomato.controller;

import com.tomato.service.PaymentService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/payments")
public class PaymentWebhookController {

    private final PaymentService paymentService;

    public PaymentWebhookController(PaymentService paymentService) {
        this.paymentService = paymentService;
    }

    @PostMapping("/webhook")
    public ResponseEntity<Map<String, Object>> paymentWebhook(
            @RequestHeader(value = "X-Signature", required = false)
            String signature,
            @RequestBody byte[] rawBody) {

        boolean duplicate =
                paymentService.processWebhook(signature, rawBody);

        return ResponseEntity.ok(
                Map.of("received", true, "duplicate", duplicate)
        );
    }
}
