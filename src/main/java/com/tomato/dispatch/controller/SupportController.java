package com.tomato.dispatch.controller;

import com.tomato.dispatch.service.AiSupportService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/support")
public class SupportController {
    private final AiSupportService aiSupportService;

    public SupportController(AiSupportService aiSupportService) {
        this.aiSupportService = aiSupportService;
    }

    @PostMapping("/ask")
    public Map<String, Object> ask(@Valid @RequestBody SupportRequest req) {
        return aiSupportService.ask(req.question(), req.order_id());
    }

    public record SupportRequest(@NotBlank String question, String order_id) {}
}
