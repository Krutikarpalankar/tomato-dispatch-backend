package com.tomato.dispatch.repository;

import com.tomato.dispatch.model.OrderEntity;
import com.tomato.dispatch.model.OrderStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface OrderRepository extends JpaRepository<OrderEntity, String> {
    Optional<OrderEntity> findByIdempotencyKey(String idempotencyKey);

    List<OrderEntity> findByAssignedRiderIdAndStatusIn(String riderId, List<OrderStatus> statuses);

    // Pessimistic write lock (SELECT ... FOR UPDATE) prevents double assignment under parallel accept races
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT o FROM OrderEntity o WHERE o.id = :id")
    Optional<OrderEntity> findByIdForUpdate(@Param("id") String id);
}
