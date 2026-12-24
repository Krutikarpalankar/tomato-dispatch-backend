# Tomato Dispatch Backend — Architecture

## 1. Architecture Overview

The application is built as a modular Spring Boot monolith. Each module handles a specific business responsibility.

## 2. Main Modules

- **User:** Registration, login, password encryption, and JWT authentication.
- **Order:** Order creation, retrieval, idempotency, and status transitions.
- **Restaurant:** Restaurant information and location.
- **Rider:** Rider information, location updates, and availability.
- **Dispatch:** Rider selection and delivery offer creation.
- **Delivery Offer:** Offer expiry, acceptance, and rider capacity management.
- **Payment:** HMAC-SHA256 webhook signature verification and payment processing.
- **Tracking:** Server-Sent Events (SSE) for order updates.
- **Support:** Database-backed order status responses.
- **Evaluation:** Test actor creation controlled by an environment variable.

## 3. Order Lifecycle

```text
PLACED
   |
   v
ACCEPTED
   |
   v
READY
   |
   v
PICKED_UP
   |
   v
DELIVERED
```

Cancellation is permitted from PLACED and ACCEPTED.

## 4. Dispatch Flow

1. Customer creates an order.
2. Payment webhook verifies payment.
3. Dispatch service runs asynchronously.
4. The service searches for an eligible nearby rider.
5. A delivery offer is created with a 30-second expiry.
6. Rider accepts the offer.
7. Database locks protect order assignment and rider capacity updates.

## 5. Authentication

Spring Security and JWT are used for authentication.

Roles:
- CUSTOMER
- RESTAURANT
- RIDER
- ADMIN

Passwords are encrypted using BCrypt.

## 6. Order Tracking

The tracking service uses Server-Sent Events (SSE) to publish order status updates to connected clients.

## 7. Database

The current development setup uses H2 in-memory database with Spring Data JPA and Hibernate.

Data is not persistent across application restarts.

## 8. Current Limitations

- Redis GEO and durable queue integration are pending.
- Dispatch is asynchronous but not backed by a durable message broker.
- The support endpoint is rule-based, not LLM-powered.
- Production database configuration, deployment, and load testing are pending.