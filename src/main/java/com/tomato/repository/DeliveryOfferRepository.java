
package com.tomato.repository;

import com.tomato.entity.DeliveryOffer;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;

public interface DeliveryOfferRepository
        extends JpaRepository<DeliveryOffer, Long> {

    List<DeliveryOffer> findByRiderId(Long riderId);

    Optional<DeliveryOffer> findByIdAndRiderId(Long id, Long riderId);

    boolean existsByOrderIdAndStatus(Long orderId, String status);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT o FROM DeliveryOffer o WHERE o.id = :id AND o.riderId = :riderId")
    Optional<DeliveryOffer> findByIdAndRiderIdForUpdate(
            @Param("id") Long id,
            @Param("riderId") Long riderId);
}
