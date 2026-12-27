package com.tomato.dispatch.security;

import com.tomato.dispatch.config.AppProperties;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.HexFormat;

@Component
public class WebhookSignatureVerifier {
    private final byte[] secret;
    private final long toleranceSec;

    public WebhookSignatureVerifier(AppProperties props) {
        String configured = props.getWebhook().getSecret();
        if (configured != null && !configured.isBlank()) {
            this.secret = configured.getBytes(StandardCharsets.UTF_8);
        } else {
            byte[] fallback = new byte[32];
            new SecureRandom().nextBytes(fallback);
            this.secret = fallback;
        }
        this.toleranceSec = props.getWebhook().getToleranceSeconds();
    }

    /**
     * Verifies X-Signature header: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
     * Rejects missing/malformed headers, stale timestamps (replay attack), and forged signatures.
     */
    public VerificationResult verify(byte[] rawBody, String header) {
        if (header == null || header.isBlank()) {
            return new VerificationResult(false, "MISSING_SIGNATURE");
        }
        String tsStr = null;
        String v1Hex = null;
        for (String part : header.split(",")) {
            String[] kv = part.trim().split("=", 2);
            if (kv.length != 2) continue;
            if ("t".equals(kv[0].trim())) tsStr = kv[1].trim();
            if ("v1".equals(kv[0].trim())) v1Hex = kv[1].trim();
        }
        if (tsStr == null || v1Hex == null || !tsStr.matches("\\d+")) {
            return new VerificationResult(false, "MALFORMED_SIGNATURE");
        }

        long ts = Long.parseLong(tsStr);
        long nowSec = Instant.now().getEpochSecond();
        if (Math.abs(nowSec - ts) > toleranceSec) {
            return new VerificationResult(false, "EXPIRED_TIMESTAMP");
        }

        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            mac.update((tsStr + ".").getBytes(StandardCharsets.UTF_8));
            byte[] expected = mac.doFinal(rawBody);
            byte[] provided = HexFormat.of().parseHex(v1Hex);
            boolean match = MessageDigest.isEqual(expected, provided);
            return new VerificationResult(match, match ? "OK" : "INVALID_SIGNATURE");
        } catch (Exception ex) {
            return new VerificationResult(false, "INVALID_SIGNATURE");
        }
    }

    public record VerificationResult(boolean valid, String reason) {}
}
