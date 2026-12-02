package com.bookstore;

import jakarta.servlet.http.HttpServletRequest;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AuthController {
    private final JdbcTemplate jdbc;
    private final Auth auth;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(10);

    public AuthController(JdbcTemplate jdbc, Auth auth) {
        this.jdbc = jdbc;
        this.auth = auth;
    }

    private Map<String, Object> userView(long id, String email, String name, String role, int points) {
        Map<String, Object> u = new LinkedHashMap<>();
        u.put("id", id);
        u.put("email", email);
        u.put("name", name);
        u.put("role", role);
        u.put("gift_points", points);
        return u;
    }

    @PostMapping("/api/auth/register")
    public ResponseEntity<Map<String, Object>> register(@RequestBody(required = false) Map<String, Object> raw) {
        Map<String, Object> b = Util.body(raw);
        String email = Util.str(b, "email");
        String name = Util.str(b, "name");
        String password = Util.str(b, "password");
        if (Util.blank(email) || Util.blank(name) || password == null || password.length() < 8) {
            throw new HttpError(400, "email, name and password (min 8 chars) are required");
        }
        Integer exists = jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE email = ?", Integer.class, email);
        if (exists != null && exists > 0) throw new HttpError(409, "Email already registered");

        Long id = jdbc.queryForObject(
                "INSERT INTO users (email, name, password_hash, gift_points) VALUES (?,?,?,?) RETURNING id",
                Long.class, email, name, encoder.encode(password), PaymentService.WELCOME_POINTS);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", userView(id, email, name, "customer", PaymentService.WELCOME_POINTS));
        out.put("token", auth.sign(id, "customer"));
        return ResponseEntity.status(201).body(out);
    }

    @PostMapping("/api/auth/login")
    public Map<String, Object> login(@RequestBody(required = false) Map<String, Object> raw) {
        Map<String, Object> b = Util.body(raw);
        String email = Util.str(b, "email");
        String password = Util.str(b, "password");
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM users WHERE email = ?", email == null ? "" : email);
        if (rows.isEmpty() || !encoder.matches(password == null ? "" : password, (String) rows.get(0).get("password_hash"))) {
            throw new HttpError(401, "Invalid credentials");
        }
        Map<String, Object> r = rows.get(0);
        long id = ((Number) r.get("id")).longValue();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", userView(id, (String) r.get("email"), (String) r.get("name"), (String) r.get("role"),
                ((Number) r.get("gift_points")).intValue()));
        out.put("token", auth.sign(id, (String) r.get("role")));
        return out;
    }

    @GetMapping("/api/me")
    public Map<String, Object> me(HttpServletRequest req) {
        Auth.Principal p = auth.require(req);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, email, name, role, gift_points FROM users WHERE id = ?", p.id());
        if (rows.isEmpty()) throw new HttpError(401, "User no longer exists");
        Map<String, Object> out = new LinkedHashMap<>(rows.get(0));
        out.put("point_value_cents", PaymentService.POINT_VALUE_CENTS);
        return out;
    }
}
