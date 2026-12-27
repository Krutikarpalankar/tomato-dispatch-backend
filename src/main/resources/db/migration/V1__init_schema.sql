-- Flyway V1: Production MySQL 8 schema for Tomato Dispatch Backend

CREATE TABLE IF NOT EXISTS riders (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    capacity INT NOT NULL DEFAULT 2,
    active_orders INT NOT NULL DEFAULT 0,
    status VARCHAR(24) NOT NULL DEFAULT 'available',
    last_lat DOUBLE,
    last_lng DOUBLE,
    speed_kmh DOUBLE DEFAULT 22.0,
    last_ping_at TIMESTAMP(3) NULL,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT chk_rider_capacity CHECK (active_orders >= 0 AND active_orders <= capacity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS orders (
    id VARCHAR(64) PRIMARY KEY,
    customer_id VARCHAR(64) NOT NULL,
    restaurant_id VARCHAR(64) NOT NULL,
    assigned_rider_id VARCHAR(64) NULL,
    status VARCHAR(24) NOT NULL,
    payment_status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    subtotal DECIMAL(10, 2) NOT NULL,
    surge_multiplier DECIMAL(4, 2) NOT NULL DEFAULT 1.00,
    delivery_fee DECIMAL(10, 2) NOT NULL DEFAULT 35.00,
    total DECIMAL(10, 2) NOT NULL,
    pickup_lat DOUBLE NOT NULL,
    pickup_lng DOUBLE NOT NULL,
    dropoff_lat DOUBLE NOT NULL,
    dropoff_lng DOUBLE NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL UNIQUE,
    batch_group_id VARCHAR(64) NULL,
    dispatch_attempts INT NOT NULL DEFAULT 0,
    attempted_rider_ids TEXT NULL,
    pickup_eta_min INT NULL,
    delivery_eta_min INT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    promised_at TIMESTAMP(3) NULL,
    accepted_at TIMESTAMP(3) NULL,
    ready_at TIMESTAMP(3) NULL,
    picked_up_at TIMESTAMP(3) NULL,
    delivered_at TIMESTAMP(3) NULL,
    version BIGINT NOT NULL DEFAULT 0,
    INDEX idx_orders_status (status),
    INDEX idx_orders_rider (assigned_rider_id),
    CONSTRAINT fk_orders_rider FOREIGN KEY (assigned_rider_id) REFERENCES riders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dispatch_offers (
    offer_id VARCHAR(64) PRIMARY KEY,
    order_id VARCHAR(64) NOT NULL,
    rider_id VARCHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL,
    distance_km DOUBLE NOT NULL,
    detour_km DOUBLE NOT NULL DEFAULT 0.0,
    batched_with_order_id VARCHAR(64) NULL,
    attempt_number INT NOT NULL,
    radius_km DOUBLE NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    expires_at TIMESTAMP(3) NOT NULL,
    responded_at TIMESTAMP(3) NULL,
    INDEX idx_offers_rider_status (rider_id, status),
    INDEX idx_offers_order_status (order_id, status),
    INDEX idx_offers_pending_expiry (status, expires_at),
    CONSTRAINT fk_offers_order FOREIGN KEY (order_id) REFERENCES orders(id),
    CONSTRAINT fk_offers_rider FOREIGN KEY (rider_id) REFERENCES riders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS processed_webhooks (
    event_id VARCHAR(128) PRIMARY KEY,
    order_id VARCHAR(64) NOT NULL,
    event_type VARCHAR(64) NOT NULL,
    received_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS delay_classifications (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_id VARCHAR(64) NOT NULL,
    category VARCHAR(48) NOT NULL,
    severity VARCHAR(16) NOT NULL,
    summary VARCHAR(500) NOT NULL,
    classified_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX idx_delays_category (category),
    CONSTRAINT fk_delays_order FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
