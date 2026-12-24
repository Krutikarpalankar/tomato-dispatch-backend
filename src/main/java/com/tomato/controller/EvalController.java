
package com.tomato.controller;

import com.tomato.entity.User;
import com.tomato.entity.Rider;
import com.tomato.entity.Restaurant;

import com.tomato.repository.UserRepository;
import com.tomato.repository.RiderRepository;
import com.tomato.repository.RestaurantRepository;

import com.tomato.security.JwtService;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;

@RestController
@RequestMapping("/api/eval")
public class EvalController {

    private final UserRepository userRepository;
    private final RiderRepository riderRepository;
    private final RestaurantRepository restaurantRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    @Value("${app.eval.enabled:false}")
    private boolean evalEnabled;

    public EvalController(
            UserRepository userRepository,
            RiderRepository riderRepository,
            RestaurantRepository restaurantRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService) {

        this.userRepository = userRepository;
        this.riderRepository = riderRepository;
        this.restaurantRepository = restaurantRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    @PostMapping("/actors")
    @Transactional
    public Map<String, Object> createActors(
            @RequestBody ActorsRequest request) {

        if (!evalEnabled) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND, "Evaluation hooks are disabled");
        }

        if (request.riders < 0 || request.restaurants < 0
                || request.customers < 0
                || request.rider_capacity < 1
                || request.near == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Invalid actor request");
        }

        if (request.riders > 200 || request.restaurants > 200
                || request.customers > 200) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, "Maximum 200 actors per type");
        }

        String batch = UUID.randomUUID().toString();

        List<Map<String, Object>> riders = new ArrayList<>();
        List<Map<String, Object>> restaurants = new ArrayList<>();
        List<Map<String, Object>> customers = new ArrayList<>();

        for (int i = 0; i < request.customers; i++) {
            User user = createUser(
                    "Customer " + (i + 1),
                    "eval-" + batch + "-customer-" + i + "@tomato.test",
                    "CUSTOMER");

            Map<String, Object> actor = new LinkedHashMap<>();
            actor.put("id", user.getId());
            actor.put("token", jwtService.generateToken(
                    user.getEmail(), user.getRole()));

            customers.add(actor);
        }

        for (int i = 0; i < request.restaurants; i++) {
            User user = createUser(
                    "Restaurant User " + (i + 1),
                    "eval-" + batch + "-restaurant-" + i + "@tomato.test",
                    "RESTAURANT");

            Restaurant restaurant = new Restaurant();
            restaurant.setName("Eval Restaurant " + (i + 1));
            restaurant.setAddress("Evaluation Test Location");
            restaurant.setLatitude(request.near.lat);
            restaurant.setLongitude(request.near.lng);
            restaurant.setActive(true);

            restaurant = restaurantRepository.save(restaurant);

            Map<String, Object> actor = new LinkedHashMap<>();
            actor.put("id", restaurant.getId());
            actor.put("token", jwtService.generateToken(
                    user.getEmail(), user.getRole()));

            restaurants.add(actor);
        }

        for (int i = 0; i < request.riders; i++) {
            User user = createUser(
                    "Rider " + (i + 1),
                    "eval-" + batch + "-rider-" + i + "@tomato.test",
                    "RIDER");

            Rider rider = new Rider();
            rider.setName("Eval Rider " + (i + 1));
            rider.setLatitude(request.near.lat + (i * 0.00001));
            rider.setLongitude(request.near.lng + (i * 0.00001));
            rider.setCapacity(request.rider_capacity);
            rider.setActiveOrders(0);
            rider.setAvailable(true);
            rider.setLocationUpdatedAt(
                    java.time.LocalDateTime.now());

            rider = riderRepository.save(rider);

            Map<String, Object> actor = new LinkedHashMap<>();
            actor.put("id", rider.getId());
            actor.put("token", jwtService.generateToken(
                    user.getEmail(), user.getRole()));
            actor.put("capacity", rider.getCapacity());

            riders.add(actor);
        }

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("riders", riders);
        response.put("restaurants", restaurants);
        response.put("customers", customers);

        return response;
    }

    private User createUser(String name, String email, String role) {
        User user = new User();
        user.setName(name);
        user.setEmail(email);
        user.setPassword(passwordEncoder.encode(UUID.randomUUID().toString()));
        user.setRole(role);

        return userRepository.save(user);
    }

    public static class ActorsRequest {
        public int riders;
        public int restaurants;
        public int customers;
        public int rider_capacity = 2;
        public Near near;
    }

    public static class Near {
        public double lat;
        public double lng;
    }
}
