
package com.tomato.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tomato.entity.Order;
import com.tomato.entity.Payment;
import com.tomato.repository.OrderRepository;
import com.tomato.repository.PaymentRepository;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;

@Service
public class PaymentService {

    private final PaymentRepository paymentRepository;
    private final OrderRepository orderRepository;
    private final ObjectMapper objectMapper;
    private final DispatchService dispatchService;

    @Value("${app.payment.webhook-secret:whsec_aiopen_r2_test}")
    private String webhookSecret;

    public PaymentService(
            PaymentRepository paymentRepository,
            OrderRepository orderRepository,
            ObjectMapper objectMapper,
            DispatchService dispatchService) {

        this.paymentRepository = paymentRepository;
        this.orderRepository = orderRepository;
        this.objectMapper = objectMapper;
        this.dispatchService = dispatchService;
    }

    @Transactional
    public synchronized boolean processWebhook(
            String signature,
            byte[] rawBody) {

        verifySignature(signature, rawBody);

        try {
            JsonNode root = objectMapper.readTree(rawBody);

            String webhookId = root.path("id").asText();
            String type = root.path("type").asText();
            JsonNode data = root.path("data");

            if (webhookId.isBlank()
                    || type.isBlank()
                    || !data.hasNonNull("order_id")
                    || !data.hasNonNull("amount")) {

                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Invalid webhook body");
            }

            if (!type.equals("payment.succeeded")) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Unsupported payment event");
            }

            if (paymentRepository.existsByWebhookId(webhookId)) {
                return true;
            }

            Long orderId = data.get("order_id").asLong();

            BigDecimal amount =
                    new BigDecimal(data.get("amount").asText());

            if (orderId <= 0 || amount.compareTo(BigDecimal.ZERO) <= 0) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Invalid payment details");
            }

            Order order = orderRepository.findById(orderId)
                    .orElseThrow(() -> new ResponseStatusException(
                            HttpStatus.NOT_FOUND,
                            "Order not found"));

            if (amount.compareTo(order.getTotal()) != 0) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "Payment amount does not match order total");
            }

            if (!"PLACED".equals(order.getStatus())) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Order is not awaiting payment");
            }

            Payment payment = new Payment();
            payment.setWebhookId(webhookId);
            payment.setOrderId(orderId);
            payment.setAmount(amount);
            payment.setStatus("SUCCESS");

            paymentRepository.saveAndFlush(payment);

            order.setStatus("ACCEPTED");
            orderRepository.save(order);

            // Start dispatch only after the payment transaction commits.
            TransactionSynchronizationManager.registerSynchronization(
                    new TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            dispatchService.dispatchOrder(orderId);
                        }
                    }
            );

            return false;

        } catch (ResponseStatusException ex) {
            throw ex;

        } catch (Exception ex) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid webhook data");
        }
    }

    private void verifySignature(String signature, byte[] rawBody) {

        try {
            if (signature == null || signature.isBlank()) {
                throw new ResponseStatusException(
                        HttpStatus.UNAUTHORIZED,
                        "Missing payment signature");
            }

            String timestamp = null;
            String receivedSignature = null;

            String[] parts = signature.split(",");

            for (String part : parts) {
                String[] values = part.trim().split("=", 2);

                if (values.length != 2) {
                    continue;
                }

                if (values[0].equals("t")) {
                    timestamp = values[1];
                }

                if (values[0].equals("v1")) {
                    receivedSignature = values[1];
                }
            }

            if (timestamp == null || receivedSignature == null) {
                throw new ResponseStatusException(
                        HttpStatus.UNAUTHORIZED,
                        "Invalid signature format");
            }

            String signedPayload = timestamp + "." +
                    new String(rawBody, StandardCharsets.UTF_8);

            Mac mac = Mac.getInstance("HmacSHA256");

            SecretKeySpec key = new SecretKeySpec(
                    webhookSecret.getBytes(StandardCharsets.UTF_8),
                    "HmacSHA256");

            mac.init(key);

            byte[] expectedSignature = mac.doFinal(
                    signedPayload.getBytes(StandardCharsets.UTF_8));

            byte[] actualSignature =
                    HexFormat.of().parseHex(receivedSignature);

            if (!MessageDigest.isEqual(
                    expectedSignature, actualSignature)) {

                throw new ResponseStatusException(
                        HttpStatus.UNAUTHORIZED,
                        "Invalid payment signature");
            }

        } catch (ResponseStatusException ex) {
            throw ex;

        } catch (Exception ex) {
            throw new ResponseStatusException(
                    HttpStatus.UNAUTHORIZED,
                    "Signature verification failed");
        }
    }
}
