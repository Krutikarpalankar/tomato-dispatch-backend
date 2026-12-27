package com.tomato.dispatch.service;

import com.tomato.dispatch.config.AppProperties;
import com.tomato.dispatch.model.RiderEntity;
import com.tomato.dispatch.repository.RiderRepository;
import org.springframework.data.geo.*;
import org.springframework.data.redis.connection.RedisGeoCommands;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.domain.geo.GeoReference;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;

/**
 * Task 2: Redis GEO & rider location management.
 *  - GEOADD riders:geo <lng> <lat> <riderId> (O(log N) in-memory)
 *  - ZADD riders:last_seen <epochMs> <riderId> (heartbeat tracking)
 *  - GEOSEARCH nearest riders within expanding radius
 *  - Scheduled sweeper removes riders silent for >60 seconds and marks them offline
 */
@Service
public class RiderGeoService {
    private static final String GEO_KEY = "riders:geo";
    private static final String SEEN_KEY = "riders:last_seen";

    private final StringRedisTemplate redis;
    private final RiderRepository riderRepo;
    private final AppProperties props;

    public RiderGeoService(StringRedisTemplate redis, RiderRepository riderRepo, AppProperties props) {
        this.redis = redis;
        this.riderRepo = riderRepo;
        this.props = props;
    }

    public void updateLocation(String riderId, double lat, double lng) {
        long nowMs = System.currentTimeMillis();
        redis.opsForGeo().add(GEO_KEY, new Point(lng, lat), riderId);
        redis.opsForZSet().add(SEEN_KEY, riderId, nowMs);
    }

    public List<NearbyRider> findNearestRiders(double lat, double lng, double radiusKm, int limit) {
        GeoResults<RedisGeoCommands.GeoLocation<String>> results = redis.opsForGeo().search(
                GEO_KEY,
                GeoReference.fromCoordinate(lng, lat),
                new Distance(radiusKm, Metrics.KILOMETERS),
                RedisGeoCommands.GeoSearchCommandArgs.newGeoSearchArgs()
                        .includeDistance()
                        .includeCoordinates()
                        .sortAscending()
                        .limit(limit)
        );

        if (results == null) return List.of();
        List<NearbyRider> out = new ArrayList<>();
        long minSeen = System.currentTimeMillis() - props.getDispatch().getRiderOfflineAfterMs();

        for (GeoResult<RedisGeoCommands.GeoLocation<String>> res : results) {
            String riderId = res.getContent().getName();
            Double lastSeen = redis.opsForZSet().score(SEEN_KEY, riderId);
            if (lastSeen == null || lastSeen < minSeen) {
                continue; // silent >60s -> excluded from dispatch
            }
            out.add(new NearbyRider(riderId, res.getDistance().getValue()));
        }
        return out;
    }

    /** Automatic 60-second offline detection sweeper running every 5 seconds. */
    @Scheduled(fixedDelay = 5000)
    public void evictStaleRiders() {
        long cutoffMs = System.currentTimeMillis() - props.getDispatch().getRiderOfflineAfterMs();
        Set<String> staleIds = redis.opsForZSet().rangeByScore(SEEN_KEY, 0, cutoffMs);
        if (staleIds == null || staleIds.isEmpty()) return;

        for (String riderId : staleIds) {
            redis.opsForGeo().remove(GEO_KEY, riderId);
            redis.opsForZSet().remove(SEEN_KEY, riderId);
            riderRepo.findById(riderId).ifPresent(r -> {
                r.setStatus("offline");
                r.setSpeedKmh(0.0);
                riderRepo.save(r);
            });
        }
    }

    public record NearbyRider(String riderId, double distanceKm) {}
}
