package com.tomato.dispatch.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

@ConfigurationProperties(prefix = "app")
public class AppProperties {
    private Jwt jwt = new Jwt();
    private Webhook webhook = new Webhook();
    private Eval eval = new Eval();
    private Dispatch dispatch = new Dispatch();
    private Ai ai = new Ai();

    public Jwt getJwt() { return jwt; }
    public Webhook getWebhook() { return webhook; }
    public Eval getEval() { return eval; }
    public Dispatch getDispatch() { return dispatch; }
    public Ai getAi() { return ai; }

    public static class Jwt {
        private String secret = "";
        private long ttlSeconds = 604800;
        public String getSecret() { return secret; }
        public void setSecret(String secret) { this.secret = secret; }
        public long getTtlSeconds() { return ttlSeconds; }
        public void setTtlSeconds(long ttlSeconds) { this.ttlSeconds = ttlSeconds; }
    }

    public static class Webhook {
        private String secret = "";
        private long toleranceSeconds = 300;
        public String getSecret() { return secret; }
        public void setSecret(String secret) { this.secret = secret; }
        public long getToleranceSeconds() { return toleranceSeconds; }
        public void setToleranceSeconds(long toleranceSeconds) { this.toleranceSeconds = toleranceSeconds; }
    }

    public static class Eval {
        private boolean enabled = false;
        public boolean isEnabled() { return enabled; }
        public void setEnabled(boolean enabled) { this.enabled = enabled; }
    }

    public static class Dispatch {
        private long offerTtlMs = 30000;
        private long riderOfflineAfterMs = 60000;
        private int maxAttempts = 12;
        private List<Double> radiiKm = List.of(3.0, 6.0, 10.0, 15.0);
        public long getOfferTtlMs() { return offerTtlMs; }
        public void setOfferTtlMs(long offerTtlMs) { this.offerTtlMs = offerTtlMs; }
        public long getRiderOfflineAfterMs() { return riderOfflineAfterMs; }
        public void setRiderOfflineAfterMs(long riderOfflineAfterMs) { this.riderOfflineAfterMs = riderOfflineAfterMs; }
        public int getMaxAttempts() { return maxAttempts; }
        public void setMaxAttempts(int maxAttempts) { this.maxAttempts = maxAttempts; }
        public List<Double> getRadiiKm() { return radiiKm; }
        public void setRadiiKm(List<Double> radiiKm) { this.radiiKm = radiiKm; }
    }

    public static class Ai {
        private String geminiApiKey = "";
        private String geminiModel = "gemini-helium";
        private String geminiBaseUrl = "https://generativelanguage.googleapis.com/v1beta/interactions";
        public String getGeminiApiKey() { return geminiApiKey; }
        public void setGeminiApiKey(String geminiApiKey) { this.geminiApiKey = geminiApiKey; }
        public String getGeminiModel() { return geminiModel; }
        public void setGeminiModel(String geminiModel) { this.geminiModel = geminiModel; }
        public String getGeminiBaseUrl() { return geminiBaseUrl; }
        public void setGeminiBaseUrl(String geminiBaseUrl) { this.geminiBaseUrl = geminiBaseUrl; }
    }
}
