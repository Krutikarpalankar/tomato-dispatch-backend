package com.tomato.dispatch.model;

import java.util.EnumMap;
import java.util.Map;
import java.util.Set;

public enum OrderStatus {
    PLACED,
    ACCEPTED,
    READY,
    PICKED_UP,
    DELIVERED,
    CANCELLED;

    private static final Map<OrderStatus, Set<OrderStatus>> LEGAL_TRANSITIONS = new EnumMap<>(OrderStatus.class);

    static {
        LEGAL_TRANSITIONS.put(PLACED, Set.of(ACCEPTED, CANCELLED));
        LEGAL_TRANSITIONS.put(ACCEPTED, Set.of(READY, CANCELLED));
        LEGAL_TRANSITIONS.put(READY, Set.of(PICKED_UP, CANCELLED));
        LEGAL_TRANSITIONS.put(PICKED_UP, Set.of(DELIVERED));
        LEGAL_TRANSITIONS.put(DELIVERED, Set.of());
        LEGAL_TRANSITIONS.put(CANCELLED, Set.of());
    }

    public boolean canTransitionTo(OrderStatus next) {
        return LEGAL_TRANSITIONS.getOrDefault(this, Set.of()).contains(next);
    }

    public Set<OrderStatus> allowedNextStates() {
        return LEGAL_TRANSITIONS.getOrDefault(this, Set.of());
    }
}
