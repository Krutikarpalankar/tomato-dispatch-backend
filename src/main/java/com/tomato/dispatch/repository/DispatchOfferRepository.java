package com.tomato.dispatch.repository;

import com.tomato.dispatch.model.DispatchOfferEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.List;

public interface DispatchOfferRepository extends JpaRepository<DispatchOfferEntity, String> {
    List<DispatchOfferEntity> findByRiderIdAndStatusAndExpiresAtAfter(String riderId, String status, Instant now);
    List<DispatchOfferEntity> findByStatusAndExpiresAtLessThanEqual(String status, Instant now);
    List<DispatchOfferEntity> findByOrderIdOrderByCreatedAtDesc(String orderId);
    List<DispatchOfferEntity> findByOrderIdAndStatus(String orderId, String status);
    boolean existsByOrderIdAndStatusAndExpiresAtAfter(String orderId, String status, Instant now);
}
