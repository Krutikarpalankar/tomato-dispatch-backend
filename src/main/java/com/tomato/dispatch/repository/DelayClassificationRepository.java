package com.tomato.dispatch.repository;

import com.tomato.dispatch.model.DelayClassificationEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface DelayClassificationRepository extends JpaRepository<DelayClassificationEntity, Long> {
    List<DelayClassificationEntity> findTop50ByOrderByClassifiedAtDesc();
}
