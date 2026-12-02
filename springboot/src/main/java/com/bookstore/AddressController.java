package com.bookstore;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AddressController {
    private final JdbcTemplate jdbc;
    private final Auth auth;

    public AddressController(JdbcTemplate jdbc, Auth auth) {
        this.jdbc = jdbc;
        this.auth = auth;
    }

    @GetMapping("/api/addresses")
    public List<Map<String, Object>> list(HttpServletRequest req) {
        return jdbc.queryForList("SELECT * FROM addresses WHERE user_id = ? ORDER BY id", auth.require(req).id());
    }

    @PostMapping("/api/addresses")
    public ResponseEntity<Map<String, Object>> create(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> raw) {
        Auth.Principal p = auth.require(req);
        Map<String, Object> a = Util.body(raw);
        for (String f : new String[] {"full_name", "line1", "city", "postal_code", "country"}) {
            if (Util.blank(Util.str(a, f))) throw new HttpError(400, f + " is required");
        }
        Long id = jdbc.queryForObject("""
                INSERT INTO addresses (user_id, full_name, line1, line2, city, state, postal_code, country, phone)
                VALUES (?,?,?,?,?,?,?,?,?) RETURNING id""", Long.class,
                p.id(), a.get("full_name"), a.get("line1"), orEmpty(a, "line2"), a.get("city"), orEmpty(a, "state"),
                a.get("postal_code"), a.get("country"), orEmpty(a, "phone"));
        return ResponseEntity.status(201).body(jdbc.queryForMap("SELECT * FROM addresses WHERE id = ?", id));
    }

    private static String orEmpty(Map<String, Object> m, String key) {
        String s = Util.str(m, key);
        return s == null ? "" : s;
    }

    @DeleteMapping("/api/addresses/{id}")
    public ResponseEntity<Void> delete(HttpServletRequest req, @PathVariable String id) {
        Auth.Principal p = auth.require(req);
        int n = jdbc.update("DELETE FROM addresses WHERE id = ? AND user_id = ?", Util.positiveInt(id, "id"), p.id());
        if (n == 0) throw new HttpError(404, "Address not found");
        return ResponseEntity.noContent().build();
    }
}
