package com.tomato.dispatch.repository;

import com.tomato.dispatch.model.ProcessedWebhookEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ProcessedWebhookRepository extends JpaRepository<ProcessedWebhookEntity, String> {
}
