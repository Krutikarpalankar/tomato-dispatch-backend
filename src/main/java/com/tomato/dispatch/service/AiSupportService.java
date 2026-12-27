package com.tomato.dispatch.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tomato.dispatch.config.AppProperties;
import com.tomato.dispatch.model.DelayClassificationEntity;
import com.tomato.dispatch.model.DispatchOfferEntity;
import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.repository.DelayClassificationRepository;
import com.tomato.dispatch.repository.DispatchOfferRepository;
import com.tomato.dispatch.repository.OrderRepository;
import com.tomato.dispatch.repository.RiderRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Task 5: Real AI-powered customer support using Gemini Interactions API with server-side tool calls.
 * Never invents order statuses or ETAs — strictly grounded in live MySQL & Redis records.
 */
@Service
public class AiSupportService {
    private final AppProperties props;
    private final OrderRepository orderRepo;
    private final RiderRepository riderRepo;
    private final DispatchOfferRepository offerRepo;
    private final DelayClassificationRepository delayRepo;
    private final ObjectMapper mapper;
    private final RestClient restClient = RestClient.create();

    public AiSupportService(
            AppProperties props,
            OrderRepository orderRepo,
            RiderRepository riderRepo,
            DispatchOfferRepository offerRepo,
            DelayClassificationRepository delayRepo,
            ObjectMapper mapper
    ) {
        this.props = props;
        this.orderRepo = orderRepo;
        this.riderRepo = riderRepo;
        this.offerRepo = offerRepo;
        this.delayRepo = delayRepo;
        this.mapper = mapper;
    }

    public Map<String, Object> ask(String question, String orderId) {
        String apiKey = props.getAi().getGeminiApiKey();
        if (apiKey == null || apiKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "GEMINI_API_KEY_NOT_CONFIGURED");
        }

        List<Map<String, Object>> tools = buildToolDefinitions();
        String systemInstruction = "You are Tomato Dispatch Support. ALWAYS call tools to read real order, "
                + "dispatch, and rider data before answering. NEVER invent statuses or ETAs. When asked why "
                + "an order is late or delayed, call classify_and_record_delay grounded in tool facts.";

        String prompt = (orderId != null && !orderId.isBlank())
                ? "Order context: " + orderId + "\nQuestion: " + question
                : question;

        List<Map<String, Object>> toolTraces = new ArrayList<>();
        List<Object> history = new ArrayList<>();
        history.add(Map.of("type", "user_input", "content", List.of(Map.of("type", "text", "text", prompt))));

        String answer = "Unable to answer right now.";

        for (int round = 0; round < 4; round++) {
            Map<String, Object> body = Map.of(
                    "model", props.getAi().getGeminiModel(),
                    "input", round == 0 ? prompt : history,
                    "system_instruction", systemInstruction,
                    "tools", tools,
                    "store", false
            );

            JsonNode resp = restClient.post()
                    .uri(props.getAi().getGeminiBaseUrl())
                    .header("x-goog-api-key", apiKey)
                    .header("Content-Type", "application/json")
                    .body(body)
                    .retrieve()
                    .body(JsonNode.class);

            if (resp == null) break;
            JsonNode steps = resp.path("steps");
            List<JsonNode> functionCalls = new ArrayList<>();
            if (steps.isArray()) {
                for (JsonNode s : steps) {
                    if ("function_call".equals(s.path("type").asText())) {
                        functionCalls.add(s);
                    }
                    history.add(mapper.convertValue(s, Object.class));
                }
            }

            if (functionCalls.isEmpty()) {
                answer = resp.path("output_text").asText(answer);
                break;
            }

            for (JsonNode call : functionCalls) {
                String fnName = call.path("name").asText();
                JsonNode args = call.path("arguments");
                Map<String, Object> result = executeTool(fnName, args);
                toolTraces.add(Map.of("name", fnName, "arguments", args, "result", result));

                try {
                    history.add(Map.of(
                            "type", "function_result",
                            "call_id", call.path("id").asText(),
                            "name", fnName,
                            "result", mapper.writeValueAsString(result)
                    ));
                } catch (Exception ignored) {}
            }
        }

        return Map.of(
                "answer", answer,
                "grounded", !toolTraces.isEmpty(),
                "tool_calls", toolTraces
        );
    }

    private Map<String, Object> executeTool(String name, JsonNode args) {
        if ("get_order_status".equals(name)) {
            String oid = args.path("order_id").asText();
            Optional<OrderEntity> opt = orderRepo.findById(oid);
            if (opt.isEmpty()) return Map.of("found", false, "order_id", oid);
            OrderEntity o = opt.get();
            List<DispatchOfferEntity> offers = offerRepo.findByOrderIdOrderByCreatedAtDesc(oid);
            long expiredCount = offers.stream().filter(f -> "EXPIRED".equals(f.getStatus())).count();
            long minPastPromised = o.getPromisedAt() != null && Instant.now().isAfter(o.getPromisedAt())
                    ? Duration.between(o.getPromisedAt(), Instant.now()).toMinutes() : 0;

            return Map.of(
                    "found", true,
                    "id", o.getId(),
                    "status", o.getStatus().name(),
                    "payment_status", o.getPaymentStatus(),
                    "total", o.getTotal(),
                    "assigned_rider_id", o.getAssignedRiderId() == null ? "NONE" : o.getAssignedRiderId(),
                    "dispatch_attempts", o.getDispatchAttempts(),
                    "expired_offers", expiredCount,
                    "minutes_past_promised", minPastPromised,
                    "delivery_eta_min", o.getDeliveryEtaMin() == null ? -1 : o.getDeliveryEtaMin()
            );
        }

        if ("get_rider_telemetry".equals(name)) {
            String rid = args.path("rider_id").asText();
            return riderRepo.findById(rid)
                    .map(r -> Map.<String, Object>of(
                            "found", true,
                            "rider_id", r.getId(),
                            "name", r.getName(),
                            "status", r.getStatus(),
                            "active_orders", r.getActiveOrders(),
                            "capacity", r.getCapacity(),
                            "speed_kmh", r.getSpeedKmh() == null ? 0 : r.getSpeedKmh()
                    ))
                    .orElse(Map.of("found", false, "rider_id", rid));
        }

        if ("classify_and_record_delay".equals(name)) {
            DelayClassificationEntity entity = new DelayClassificationEntity();
            entity.setOrderId(args.path("order_id").asText());
            entity.setCategory(args.path("category").asText("UNKNOWN"));
            entity.setSeverity(args.path("severity").asText("medium"));
            entity.setSummary(args.path("summary").asText("Classified from order telemetry."));
            delayRepo.save(entity);
            return Map.of("recorded", true, "category", entity.getCategory());
        }

        return Map.of("error", "Unknown tool: " + name);
    }

    private List<Map<String, Object>> buildToolDefinitions() {
        return List.of(
                Map.of(
                        "type", "function",
                        "name", "get_order_status",
                        "description", "Read authoritative order status, payment status, ETA, and offer expiry counts.",
                        "parameters", Map.of(
                                "type", "object",
                                "properties", Map.of("order_id", Map.of("type", "string")),
                                "required", List.of("order_id")
                        )
                ),
                Map.of(
                        "type", "function",
                        "name", "get_rider_telemetry",
                        "description", "Fetch real-time rider online status, speed, and load vs capacity.",
                        "parameters", Map.of(
                                "type", "object",
                                "properties", Map.of("rider_id", Map.of("type", "string")),
                                "required", List.of("rider_id")
                        )
                ),
                Map.of(
                        "type", "function",
                        "name", "classify_and_record_delay",
                        "description", "Classify the root delay reason for ops analytics.",
                        "parameters", Map.of(
                                "type", "object",
                                "properties", Map.of(
                                        "order_id", Map.of("type", "string"),
                                        "category", Map.of("type", "string"),
                                        "severity", Map.of("type", "string"),
                                        "summary", Map.of("type", "string")
                                ),
                                "required", List.of("order_id", "category", "severity", "summary")
                        )
                )
        );
    }
}
