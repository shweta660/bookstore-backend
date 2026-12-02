package com.bookstore;

import jakarta.servlet.http.HttpServletRequest;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class CartController {
    private final JdbcTemplate jdbc;
    private final Auth auth;

    public CartController(JdbcTemplate jdbc, Auth auth) {
        this.jdbc = jdbc;
        this.auth = auth;
    }

    private Map<String, Object> cartFor(long userId) {
        List<Map<String, Object>> items = jdbc.queryForList("""
                SELECT c.book_id, b.title, b.price_cents, c.quantity, b.price_cents * c.quantity AS line_cents, b.delivery_days
                FROM cart_items c JOIN books b ON b.id = c.book_id WHERE c.user_id = ? ORDER BY b.title, b.id""", userId);
        long total = 0;
        for (Map<String, Object> i : items) {
            i.put("estimated_delivery", Util.deliveryDate(((Number) i.remove("delivery_days")).intValue()));
            total += ((Number) i.get("line_cents")).longValue();
        }
        Map<String, Object> cart = new LinkedHashMap<>();
        cart.put("items", items);
        cart.put("total_cents", total);
        return cart;
    }

    private int stockOf(long bookId) {
        List<Integer> rows = jdbc.queryForList("SELECT stock FROM books WHERE id = ?", Integer.class, bookId);
        if (rows.isEmpty()) throw new HttpError(404, "Book not found");
        return rows.get(0);
    }

    @GetMapping("/api/cart")
    public Map<String, Object> view(HttpServletRequest req) {
        return cartFor(auth.require(req).id());
    }

    @PostMapping("/api/cart/items")
    public ResponseEntity<Map<String, Object>> add(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> raw) {
        Auth.Principal p = auth.require(req);
        Map<String, Object> b = Util.body(raw);
        long bookId = Util.positiveInt(b.get("book_id"), "book_id");
        long qty = Util.positiveInt(b.get("quantity") == null ? 1 : b.get("quantity"), "quantity");
        int stock = stockOf(bookId);
        List<Integer> current = jdbc.queryForList("SELECT quantity FROM cart_items WHERE user_id = ? AND book_id = ?",
                Integer.class, p.id(), bookId);
        long newQty = (current.isEmpty() ? 0 : current.get(0)) + qty;
        if (newQty > stock) throw new HttpError(409, "Only " + stock + " in stock");
        jdbc.update("""
                INSERT INTO cart_items (user_id, book_id, quantity) VALUES (?,?,?)
                ON CONFLICT (user_id, book_id) DO UPDATE SET quantity = EXCLUDED.quantity""", p.id(), bookId, newQty);
        return ResponseEntity.status(201).body(cartFor(p.id()));
    }

    /** Set an absolute quantity for a line already in the cart. */
    @PutMapping("/api/cart/items/{bookId}")
    public Map<String, Object> set(HttpServletRequest req, @PathVariable String bookId,
                                   @RequestBody(required = false) Map<String, Object> raw) {
        Auth.Principal p = auth.require(req);
        long id = Util.positiveInt(bookId, "bookId");
        long qty = Util.positiveInt(Util.body(raw).get("quantity"), "quantity");
        int stock = stockOf(id);
        if (qty > stock) throw new HttpError(409, "Only " + stock + " in stock");
        int n = jdbc.update("UPDATE cart_items SET quantity = ? WHERE user_id = ? AND book_id = ?", qty, p.id(), id);
        if (n == 0) throw new HttpError(404, "Item not in cart");
        return cartFor(p.id());
    }

    @DeleteMapping("/api/cart/items/{bookId}")
    public Map<String, Object> remove(HttpServletRequest req, @PathVariable String bookId) {
        Auth.Principal p = auth.require(req);
        jdbc.update("DELETE FROM cart_items WHERE user_id = ? AND book_id = ?", p.id(), Util.positiveInt(bookId, "bookId"));
        return cartFor(p.id());
    }
}
