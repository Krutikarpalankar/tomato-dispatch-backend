
package com.tomato.service;

import com.tomato.dto.RiderRequest;
import com.tomato.dto.RiderLocationRequest;
import com.tomato.entity.Rider;
import com.tomato.repository.RiderRepository;

import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.List;

@Service
public class RiderService {

    private final RiderRepository riderRepository;

    public RiderService(RiderRepository riderRepository) {
        this.riderRepository = riderRepository;
    }

    public Rider createRider(RiderRequest request) {

        Rider rider = new Rider();

        rider.setName(request.getName());
        rider.setLatitude(request.getLatitude());
        rider.setLongitude(request.getLongitude());
        rider.setCapacity(request.getCapacity());

        return riderRepository.save(rider);
    }

    public List<Rider> getAllRiders() {
        return riderRepository.findAll();
    }

    public Rider getRider(Long id) {

        return riderRepository.findById(id)
                .orElseThrow(() ->
                        new RuntimeException("Rider not found"));
    }

    public Rider updateLocation(
            Long id,
            RiderLocationRequest request) {

        Rider rider = getRider(id);

        rider.setLatitude(request.getLatitude());
        rider.setLongitude(request.getLongitude());
        rider.setLocationUpdatedAt(LocalDateTime.now());

        return riderRepository.save(rider);
    }

    public List<Rider> getOnlineRiders() {

        LocalDateTime cutoff =
                LocalDateTime.now().minusSeconds(60);

        return riderRepository.findAll().stream()
                .filter(rider ->
                        rider.getLocationUpdatedAt() != null)
                .filter(rider ->
                        rider.getLocationUpdatedAt().isAfter(cutoff))
                .filter(Rider::isAvailable)
                .toList();
    }

    public Rider findNearestRider(
            double latitude,
            double longitude) {

        return getOnlineRiders().stream()
                .filter(rider ->
                        rider.getActiveOrders() < rider.getCapacity())
                .min((r1, r2) -> Double.compare(
                        calculateDistance(
                                latitude, longitude,
                                r1.getLatitude(), r1.getLongitude()),
                        calculateDistance(
                                latitude, longitude,
                                r2.getLatitude(), r2.getLongitude())
                ))
                .orElse(null);
    }

    private double calculateDistance(
            double lat1, double lon1,
            double lat2, double lon2) {

        double earthRadius = 6371;

        double latDistance =
                Math.toRadians(lat2 - lat1);

        double lonDistance =
                Math.toRadians(lon2 - lon1);

        double a =
                Math.sin(latDistance / 2) *
                Math.sin(latDistance / 2) +
                Math.cos(Math.toRadians(lat1)) *
                Math.cos(Math.toRadians(lat2)) *
                Math.sin(lonDistance / 2) *
                Math.sin(lonDistance / 2);

        double c =
                2 * Math.atan2(
                        Math.sqrt(a),
                        Math.sqrt(1 - a));

        return earthRadius * c;
    }
}
