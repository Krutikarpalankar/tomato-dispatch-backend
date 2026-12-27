package com.tomato.dispatch.security;

import com.tomato.dispatch.config.AppProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Date;

@Service
public class JwtService {
    private final SecretKey key;
    private final long ttlSeconds;

    public JwtService(AppProperties props) {
        String configured = props.getJwt().getSecret();
        byte[] secretBytes;
        if (configured != null && configured.length() >= 32) {
            secretBytes = configured.getBytes(StandardCharsets.UTF_8);
        } else {
            // Safe ephemeral in-memory key if JWT_SECRET env var is not configured
            secretBytes = new byte[32];
            new SecureRandom().nextBytes(secretBytes);
        }
        this.key = Keys.hmacShaKeyFor(secretBytes);
        this.ttlSeconds = props.getJwt().getTtlSeconds();
    }

    public String signToken(String subject, String role) {
        Instant now = Instant.now();
        return Jwts.builder()
                .subject(subject)
                .claim("role", role)
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plusSeconds(ttlSeconds)))
                .signWith(key, Jwts.SIG.HS256)
                .compact();
    }

    public Claims verifyToken(String token) {
        return Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }
}
