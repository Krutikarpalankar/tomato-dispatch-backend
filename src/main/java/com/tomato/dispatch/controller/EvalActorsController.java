package com.tomato.dispatch.controller;

import com.tomato.dispatch.config.AppProperties;
import com.tomato.dispatch.model.RiderEntity;
import com.tomato.dispatch.repository.RiderRepository;
import com.tomato.dispatch.security.JwtService;
import com.tomato.dispatch.service.RiderGeoService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.*;

/** Exact Round 2 Test Hook: POST /api/eval/actors */
@RestController
@RequestMapping("/api/eval")
public class EvalActorsController {
    private final AppProperties props;
    private final RiderRepository riderRepo;
    private final RiderGeoService geoService;
    private final JwtService jwtService;

    public EvalActorsController(AppProperties props, RiderRepository riderRepo, RiderGeoService geoService, JwtService jwtService) {
        this.props = props;
        this.riderRepo = riderRepo;
        this.geoService = geoService;
        this.jwtService = jwtService;
    }

    @PostMapping("/actors")
    public Map<String, Object> spawnActors(@Valid @RequestBody EvalRequest req) {
        if (!props.getEval().isEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "EVAL_HOOKS_DISABLED");
        }
        Random rnd = new Random();
        int capacity = req.rider_capacity() != null ? req.rider_capacity() : 2;

        List<Map<String, Object>> ridersOut = new ArrayList<>();
        for (int i = 0; i < req.riders(); i++) {
            String id = "rid_" + UUID.randomUUID().toString().substring(0, 8);
            double lat = req.near().lat() + (rnd.nextDouble() - 0.5) * 0.015;
            double lng = req.near().lng() + (rnd.nextDouble() - 0.5) * 0.015;
            RiderEntity r = new RiderEntity();
            r.setId(id);
            r.setName("Eval Rider " + (i + 1));
            r.setCapacity(capacity);
            r.setStatus("available");
            r.setLastLat(lat);
            r.setLastLng(lng);
            r.setLastPingAt(Instant.now());
            riderRepo.save(r);
            geoService.updateLocation(id, lat, lng);
            ridersOut.add(Map.of("id", id, "token", jwtService.signToken(id, "rider"), "capacity", capacity));
        }

        List<Map<String, String>> restsOut = new ArrayList<>();
        for (int i = 0; i < req.restaurants(); i++) {
            String id = "rest_" + UUID.randomUUID().toString().substring(0, 8);
            restsOut.add(Map.of("id", id, "token", jwtService.signToken(id, "restaurant")));
        }

        List<Map<String, String>> custsOut = new ArrayList<>();
        for (int i = 0; i < req.customers(); i++) {
            String id = "cust_" + UUID.randomUUID().toString().substring(0, 8);
            custsOut.add(Map.of("id", id, "token", jwtService.signToken(id, "customer")));
        }

        return Map.of("riders", ridersOut, "restaurants", restsOut, "customers", custsOut);
    }

    public record Near(double lat, double lng) {}
    public record EvalRequest(
            @Min(1) @Max(500) int riders,
            @Min(1) @Max(100) int restaurants,
            @Min(1) @Max(200) int customers,
            @NotNull Near near,
            Integer rider_capacity
    ) {}
}
