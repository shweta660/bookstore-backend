package com.bookstore;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Date;
import javax.crypto.SecretKey;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** JWT signing and the bearer-token checks used by every protected endpoint. */
@Component
public class Auth {
    public record Principal(long id, String role) {
        public boolean isAdmin() {
            return "admin".equals(role);
        }
    }

    private static final long TTL_MS = 8L * 60 * 60 * 1000;
    private final SecretKey key;

    public Auth(@Value("${jwt.secret}") String secret) {
        // Hash the configured secret so any length gives a valid 256-bit HMAC key.
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(secret.getBytes(StandardCharsets.UTF_8));
            this.key = Keys.hmacShaKeyFor(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public String sign(long userId, String role) {
        Date now = new Date();
        return Jwts.builder()
                .subject(Long.toString(userId))
                .claim("role", role)
                .issuedAt(now)
                .expiration(new Date(now.getTime() + TTL_MS))
                .signWith(key)
                .compact();
    }

    public Principal require(HttpServletRequest req) {
        String header = req.getHeader("Authorization");
        String[] parts = header == null ? new String[0] : header.split(" ");
        if (parts.length != 2 || !"Bearer".equals(parts[0]) || parts[1].isBlank()) {
            throw new HttpError(401, "Missing bearer token");
        }
        try {
            Claims c = Jwts.parser().verifyWith(key).build().parseSignedClaims(parts[1]).getPayload();
            return new Principal(Long.parseLong(c.getSubject()), c.get("role", String.class));
        } catch (JwtException | IllegalArgumentException e) {
            throw new HttpError(401, "Invalid or expired token");
        }
    }

    public Principal requireAdmin(HttpServletRequest req) {
        Principal p = require(req);
        if (!p.isAdmin()) throw new HttpError(403, "Admin access required");
        return p;
    }
}
