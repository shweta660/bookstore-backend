package com.bookstore;

import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class CatalogController {
    private final JdbcTemplate jdbc;
    private final Auth auth;

    public CatalogController(JdbcTemplate jdbc, Auth auth) {
        this.jdbc = jdbc;
        this.auth = auth;
    }

    @GetMapping("/api/categories")
    public List<Map<String, Object>> categories() {
        return jdbc.queryForList("SELECT category AS name, COUNT(*) AS count FROM books GROUP BY category ORDER BY category");
    }

    @GetMapping("/api/brands")
    public List<Map<String, Object>> brands(@RequestParam(required = false) String category) {
        if (category != null && !category.isEmpty()) {
            return jdbc.queryForList(
                    "SELECT brand AS name, COUNT(*) AS count FROM books WHERE category = ? GROUP BY brand ORDER BY brand", category);
        }
        return jdbc.queryForList("SELECT brand AS name, COUNT(*) AS count FROM books GROUP BY brand ORDER BY brand");
    }

    @GetMapping("/api/books")
    public List<Map<String, Object>> list(@RequestParam(required = false) String q,
                                          @RequestParam(required = false) String category,
                                          @RequestParam(required = false) String brand,
                                          @RequestParam(required = false) String author,
                                          @RequestParam(required = false) String limit,
                                          @RequestParam(required = false) String offset) {
        List<String> where = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        if (q != null && !q.isEmpty()) {
            where.add("(title ILIKE ? OR description ILIKE ? OR author ILIKE ?)");
            for (int i = 0; i < 3; i++) params.add("%" + q + "%");
        }
        if (category != null && !category.isEmpty()) { where.add("category = ?"); params.add(category); }
        if (brand != null && !brand.isEmpty()) { where.add("brand = ?"); params.add(brand); }
        if (author != null && !author.isEmpty()) { where.add("author ILIKE ?"); params.add("%" + author + "%"); }
        params.add(Util.intParam(limit, 20, 1, 100));
        params.add(Util.intParam(offset, 0, 0, Integer.MAX_VALUE));
        String sql = "SELECT * FROM books " + (where.isEmpty() ? "" : "WHERE " + String.join(" AND ", where))
                + " ORDER BY title, id LIMIT ? OFFSET ?";
        return jdbc.queryForList(sql, params.toArray()).stream().map(Util::bookView).collect(Collectors.toList());
    }

    private Map<String, Object> findBook(long id) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM books WHERE id = ?", id);
        if (rows.isEmpty()) throw new HttpError(404, "Book not found");
        return rows.get(0);
    }

    @GetMapping("/api/books/{id}")
    public Map<String, Object> get(@PathVariable String id) {
        return Util.bookView(findBook(Util.positiveInt(id, "id")));
    }

    /** Related products: same author (strongest), then same category, then same brand. */
    @GetMapping("/api/books/{id}/related")
    public List<Map<String, Object>> related(@PathVariable String id) {
        Map<String, Object> book = findBook(Util.positiveInt(id, "id"));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT *, (CASE WHEN author = ? THEN 3 ELSE 0 END)
                        + (CASE WHEN category = ? THEN 2 ELSE 0 END)
                        + (CASE WHEN brand = ? THEN 1 ELSE 0 END) AS score
                FROM books WHERE id != ? AND (author = ? OR category = ? OR brand = ?)
                ORDER BY score DESC, title, id LIMIT 4""",
                book.get("author"), book.get("category"), book.get("brand"), book.get("id"),
                book.get("author"), book.get("category"), book.get("brand"));
        return rows.stream().map(r -> { r.remove("score"); return Util.bookView(r); }).collect(Collectors.toList());
    }

    private static void validate(Map<String, Object> b) {
        for (String f : new String[] {"isbn", "title", "author", "category", "brand"}) {
            if (Util.blank(Util.str(b, f))) throw new HttpError(400, "isbn, title, author, category and brand are required");
        }
        if (!Util.isNonNegInt(b.get("price_cents"))) throw new HttpError(400, "price_cents must be a non-negative integer");
        if (b.get("stock") != null && !Util.isNonNegInt(b.get("stock"))) throw new HttpError(400, "stock must be a non-negative integer");
        Object dd = b.get("delivery_days");
        if (dd != null && (!Util.isInt(dd) || ((Number) dd).longValue() < 1)) {
            throw new HttpError(400, "delivery_days must be a positive integer");
        }
    }

    private static Object def(Map<String, Object> m, String key, Object fallback) {
        Object v = m.get(key);
        return v == null ? fallback : v;
    }

    @PostMapping("/api/books")
    public ResponseEntity<Map<String, Object>> create(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> raw) {
        auth.requireAdmin(req);
        Map<String, Object> b = new LinkedHashMap<>(Map.of("brand", "Independent", "description", "", "stock", 0, "delivery_days", 3));
        Util.body(raw).forEach((k, v) -> { if (v != null) b.put(k, v); });
        validate(b);
        try {
            Long id = jdbc.queryForObject("""
                    INSERT INTO books (isbn, title, author, category, brand, description, price_cents, stock, delivery_days)
                    VALUES (?,?,?,?,?,?,?,?,?) RETURNING id""", Long.class,
                    b.get("isbn"), b.get("title"), b.get("author"), b.get("category"), b.get("brand"), b.get("description"),
                    b.get("price_cents"), b.get("stock"), b.get("delivery_days"));
            return ResponseEntity.status(201).body(Util.bookView(findBook(id)));
        } catch (DuplicateKeyException e) {
            throw new HttpError(409, "ISBN already exists");
        }
    }

    @PutMapping("/api/books/{id}")
    public Map<String, Object> update(HttpServletRequest req, @PathVariable String id,
                                      @RequestBody(required = false) Map<String, Object> raw) {
        auth.requireAdmin(req);
        long bookId = Util.positiveInt(id, "id");
        Map<String, Object> merged = new LinkedHashMap<>(findBook(bookId));
        Util.body(raw).forEach((k, v) -> { if (v != null) merged.put(k, v); });
        validate(merged);
        try {
            jdbc.update("""
                    UPDATE books SET isbn=?, title=?, author=?, category=?, brand=?, description=?,
                    price_cents=?, stock=?, delivery_days=? WHERE id=?""",
                    merged.get("isbn"), merged.get("title"), merged.get("author"), merged.get("category"), merged.get("brand"),
                    def(merged, "description", ""), merged.get("price_cents"), def(merged, "stock", 0),
                    def(merged, "delivery_days", 3), bookId);
        } catch (DuplicateKeyException e) {
            throw new HttpError(409, "ISBN already exists");
        }
        return Util.bookView(findBook(bookId));
    }

    @DeleteMapping("/api/books/{id}")
    public ResponseEntity<Void> delete(HttpServletRequest req, @PathVariable String id) {
        auth.requireAdmin(req);
        int n;
        try {
            n = jdbc.update("DELETE FROM books WHERE id = ?", Util.positiveInt(id, "id"));
        } catch (org.springframework.dao.DataIntegrityViolationException e) {
            throw new HttpError(409, "Book is part of existing orders and cannot be deleted");
        }
        if (n == 0) throw new HttpError(404, "Book not found");
        return ResponseEntity.noContent().build();
    }
}
