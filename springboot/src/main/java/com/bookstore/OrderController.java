package com.bookstore;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class OrderController {
    private static final List<String> STATUSES = List.of("pending", "paid", "shipped", "delivered", "cancelled");
    private static final List<String> CANCELLABLE = List.of("pending", "paid");

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Auth auth;
    private final PaymentService payments;
    private final ObjectMapper mapper;

    public OrderController(JdbcTemplate jdbc, TransactionTemplate tx, Auth auth, PaymentService payments, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.auth = auth;
        this.payments = payments;
        this.mapper = mapper;
    }

    // ---------- Misc ----------
    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok");
    }

    @GetMapping("/api")
    public Map<String, Object> root() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", "Bookstore API");
        m.put("status", "running");
        m.put("spec", "/openapi.yaml");
        m.put("try", List.of("/health", "/api/books", "/api/categories", "/api/brands", "/api/books?q=python"));
        return m;
    }

    // ---------- Order view ----------
    private Map<String, Object> orderView(long id) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM orders WHERE id = ?", id);
        if (rows.isEmpty()) return null;
        Map<String, Object> o = Util.clean(rows.get(0));
        o.put("items", jdbc.queryForList(
                "SELECT book_id, title, unit_price_cents, quantity FROM order_items WHERE order_id = ? ORDER BY id", id));
        Object addr = o.get("shipping_address");
        try {
            o.put("shipping_address", addr == null ? null : mapper.readValue((String) addr, Map.class));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Corrupt shipping address on order " + id, e);
        }
        Instant deadline = Instant.parse((String) o.get("created_at")).plus(Duration.ofHours(PaymentService.CANCEL_WINDOW_HOURS));
        o.put("cancel_deadline", deadline.toString());
        o.put("cancellable", CANCELLABLE.contains((String) o.get("status")) && !Instant.now().isAfter(deadline));
        o.put("refunded_cents", "cancelled".equals(o.get("status")) ? o.get("amount_paid_cents") : 0);
        return o;
    }

    private Map<String, Object> visibleOrder(Auth.Principal p, String id) {
        Map<String, Object> o = orderView(Util.positiveInt(id, "id"));
        if (o == null || (((Number) o.get("user_id")).longValue() != p.id() && !p.isAdmin())) {
            throw new HttpError(404, "Order not found");
        }
        return o;
    }

    // ---------- Checkout ----------
    @PostMapping("/api/orders")
    public ResponseEntity<Map<String, Object>> checkout(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> raw) {
        Auth.Principal p = auth.require(req);
        Map<String, Object> b = Util.body(raw);

        Object pts = b.get("points_to_redeem") == null ? 0 : b.get("points_to_redeem");
        if (!Util.isNonNegInt(pts)) throw new HttpError(400, "points_to_redeem must be a non-negative integer");
        long points = ((Number) pts).longValue();

        long addressId = Util.positiveInt(b.get("address_id"), "address_id");
        List<Map<String, Object>> addrRows = jdbc.queryForList(
                "SELECT * FROM addresses WHERE id = ? AND user_id = ?", addressId, p.id());
        if (addrRows.isEmpty()) throw new HttpError(400, "address_id does not match one of your addresses");
        Map<String, Object> a = addrRows.get(0);
        String method = Util.str(b, "payment_method");
        Map<String, Object> card = Util.asMap(b.get("card"));

        Long orderId = tx.execute(status -> {
            // Lock the user and the books involved so concurrent checkouts cannot oversell or double-spend points.
            int balance = jdbc.queryForObject("SELECT gift_points FROM users WHERE id = ? FOR UPDATE", Integer.class, p.id());
            List<Map<String, Object>> lines = jdbc.queryForList("""
                    SELECT c.book_id, c.quantity, b.title, b.price_cents, b.stock, b.delivery_days
                    FROM cart_items c JOIN books b ON b.id = c.book_id WHERE c.user_id = ?
                    ORDER BY b.id FOR UPDATE OF b""", p.id());
            if (lines.isEmpty()) throw new HttpError(400, "Cart is empty");
            long total = 0;
            int maxDays = 1;
            for (Map<String, Object> l : lines) {
                int qty = ((Number) l.get("quantity")).intValue();
                if (qty > ((Number) l.get("stock")).intValue()) {
                    throw new HttpError(409, "Insufficient stock for \"" + l.get("title") + "\"");
                }
                total += ((Number) l.get("price_cents")).longValue() * qty;
                maxDays = Math.max(maxDays, ((Number) l.get("delivery_days")).intValue());
            }
            if (points > balance) throw new HttpError(400, "Not enough gift points (balance " + balance + ")");
            long discount = points * PaymentService.POINT_VALUE_CENTS;
            if (discount > total) throw new HttpError(400, "Redeemed points exceed the order total");
            long paid = total - discount;

            // Fully covered by points: no card needed. Otherwise charge; a decline rolls everything back.
            String payMethod = "gift_points";
            String ref = null;
            String last4 = null;
            if (paid > 0) {
                PaymentService.Charge ch = payments.charge(method, card);
                payMethod = method;
                ref = ch.reference();
                last4 = ch.last4();
            }
            long earned = paid / 100; // 1 point per whole currency unit actually paid

            Map<String, Object> ship = new LinkedHashMap<>();
            for (String k : new String[] {"full_name", "line1", "line2", "city", "state", "postal_code", "country", "phone"}) {
                ship.put(k, a.get(k));
            }
            String shipJson;
            try {
                shipJson = mapper.writeValueAsString(ship);
            } catch (JsonProcessingException e) {
                throw new IllegalStateException(e);
            }

            Long id = jdbc.queryForObject("""
                    INSERT INTO orders (user_id, total_cents, status, discount_cents, amount_paid_cents, points_redeemed,
                                        points_earned, payment_method, card_last4, payment_ref, shipping_address, estimated_delivery)
                    VALUES (?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id""", Long.class,
                    p.id(), total, discount, paid, points, earned, payMethod, last4, ref, shipJson, Util.deliveryDate(maxDays));
            for (Map<String, Object> l : lines) {
                jdbc.update("INSERT INTO order_items (order_id, book_id, title, unit_price_cents, quantity) VALUES (?,?,?,?,?)",
                        id, l.get("book_id"), l.get("title"), l.get("price_cents"), l.get("quantity"));
                jdbc.update("UPDATE books SET stock = stock - ? WHERE id = ?", l.get("quantity"), l.get("book_id"));
            }
            jdbc.update("DELETE FROM cart_items WHERE user_id = ?", p.id());
            jdbc.update("UPDATE users SET gift_points = gift_points - ? + ? WHERE id = ?", points, earned, p.id());
            return id;
        });
        return ResponseEntity.status(201).body(orderView(orderId));
    }

    // ---------- History ----------
    /** Purchased books (excluding cancelled orders), most recently bought first. */
    @GetMapping("/api/orders/buy-again")
    public List<Map<String, Object>> buyAgain(HttpServletRequest req) {
        Auth.Principal p = auth.require(req);
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT b.*, SUM(oi.quantity) AS times_bought, MAX(o.created_at) AS last_ordered
                FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN books b ON b.id = oi.book_id
                WHERE o.user_id = ? AND o.status != 'cancelled'
                GROUP BY b.id ORDER BY last_ordered DESC, b.id DESC""", p.id());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            Map<String, Object> v = Util.bookView(r);
            v.put("in_stock", ((Number) r.get("stock")).intValue() > 0);
            out.add(v);
        }
        return out;
    }

    @GetMapping("/api/orders")
    public List<Map<String, Object>> list(HttpServletRequest req) {
        Auth.Principal p = auth.require(req);
        List<Long> ids = p.isAdmin()
                ? jdbc.queryForList("SELECT id FROM orders ORDER BY id DESC", Long.class)
                : jdbc.queryForList("SELECT id FROM orders WHERE user_id = ? ORDER BY id DESC", Long.class, p.id());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Long id : ids) out.add(orderView(id));
        return out;
    }

    @GetMapping("/api/orders/{id}")
    public Map<String, Object> get(HttpServletRequest req, @PathVariable String id) {
        return visibleOrder(auth.require(req), id);
    }

    // ---------- Cancellation ----------
    /** Cancel: restocks books, returns redeemed points and takes back points earned from this order. */
    private Map<String, Object> cancel(long orderId, boolean enforceWindow) {
        tx.executeWithoutResult(status -> {
            // Lock the order row so two concurrent cancels cannot both restock.
            jdbc.queryForList("SELECT id FROM orders WHERE id = ? FOR UPDATE", orderId);
            Map<String, Object> o = orderView(orderId);
            String st = (String) o.get("status");
            if ("cancelled".equals(st)) throw new HttpError(409, "Order is already cancelled");
            if (!CANCELLABLE.contains(st)) throw new HttpError(409, "Cannot cancel an order that is " + st);
            if (enforceWindow && Instant.now().isAfter(Instant.parse((String) o.get("cancel_deadline")))) {
                throw new HttpError(409, "The 48-hour cancellation window has passed");
            }
            jdbc.update("UPDATE orders SET status = 'cancelled', cancelled_at = now() WHERE id = ?", orderId);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> items = (List<Map<String, Object>>) o.get("items");
            for (Map<String, Object> i : items) {
                jdbc.update("UPDATE books SET stock = stock + ? WHERE id = ?", i.get("quantity"), i.get("book_id"));
            }
            jdbc.update("UPDATE users SET gift_points = GREATEST(0, gift_points + ? - ?) WHERE id = ?",
                    o.get("points_redeemed"), o.get("points_earned"), o.get("user_id"));
        });
        return orderView(orderId);
    }

    @PostMapping("/api/orders/{id}/cancel")
    public Map<String, Object> cancel(HttpServletRequest req, @PathVariable String id) {
        Auth.Principal p = auth.require(req);
        Map<String, Object> o = visibleOrder(p, id);
        return cancel(((Number) o.get("id")).longValue(), !p.isAdmin());
    }

    @PatchMapping("/api/orders/{id}/status")
    public Map<String, Object> setStatus(HttpServletRequest req, @PathVariable String id,
                                         @RequestBody(required = false) Map<String, Object> raw) {
        Auth.Principal p = auth.requireAdmin(req);
        Map<String, Object> o = visibleOrder(p, id);
        String status = Util.str(Util.body(raw), "status");
        if (status == null || !STATUSES.contains(status)) throw new HttpError(400, "Invalid status");
        long orderId = ((Number) o.get("id")).longValue();
        if ("cancelled".equals(status)) return cancel(orderId, false);
        if ("cancelled".equals(o.get("status"))) throw new HttpError(409, "A cancelled order cannot be changed");
        jdbc.update("UPDATE orders SET status = ? WHERE id = ?", status, orderId);
        return orderView(orderId);
    }

    // ---------- Recommendations ----------
    /**
     * Score unpurchased in-stock books by affinity with what the user has bought (author > category > brand).
     * Users with no history get the best-selling titles overall.
     */
    @GetMapping("/api/recommendations")
    public List<Map<String, Object>> recommendations(HttpServletRequest req, @RequestParam(required = false) String limit) {
        Auth.Principal p = auth.require(req);
        int max = Util.intParam(limit, 4, 1, 20);
        List<Map<String, Object>> bought = jdbc.queryForList("""
                SELECT b.id, b.author, b.category, b.brand, SUM(oi.quantity) AS qty
                FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN books b ON b.id = oi.book_id
                WHERE o.user_id = ? AND o.status != 'cancelled' GROUP BY b.id""", p.id());

        List<Map<String, Object>> out = new ArrayList<>();
        if (bought.isEmpty()) {
            List<Map<String, Object>> popular = jdbc.queryForList("""
                    SELECT b.*, COALESCE(SUM(CASE WHEN o.id IS NOT NULL THEN oi.quantity END), 0) AS sold FROM books b
                    LEFT JOIN order_items oi ON oi.book_id = b.id
                    LEFT JOIN orders o ON o.id = oi.order_id AND o.status != 'cancelled'
                    WHERE b.stock > 0 GROUP BY b.id ORDER BY sold DESC, b.title, b.id LIMIT ?""", max);
            for (Map<String, Object> r : popular) {
                r.remove("sold");
                Map<String, Object> v = Util.bookView(r);
                v.put("reason", "Popular right now");
                out.add(v);
            }
            return out;
        }

        Map<String, Long> authors = new HashMap<>();
        Map<String, Long> categories = new HashMap<>();
        Map<String, Long> brands = new HashMap<>();
        Set<Long> owned = new HashSet<>();
        for (Map<String, Object> r : bought) {
            long qty = ((Number) r.get("qty")).longValue();
            authors.merge((String) r.get("author"), qty, Long::sum);
            categories.merge((String) r.get("category"), qty, Long::sum);
            brands.merge((String) r.get("brand"), qty, Long::sum);
            owned.add(((Number) r.get("id")).longValue());
        }

        record Scored(long score, Map<String, Object> view) {}
        List<Scored> ranked = new ArrayList<>();
        for (Map<String, Object> b : jdbc.queryForList("SELECT * FROM books WHERE stock > 0")) {
            if (owned.contains(((Number) b.get("id")).longValue())) continue;
            String author = (String) b.get("author");
            String category = (String) b.get("category");
            String brand = (String) b.get("brand");
            long score = 3 * authors.getOrDefault(author, 0L) + 2 * categories.getOrDefault(category, 0L) + brands.getOrDefault(brand, 0L);
            if (score <= 0) continue;
            Map<String, Object> v = Util.bookView(b);
            v.put("reason", authors.containsKey(author) ? "More by " + author
                    : categories.containsKey(category) ? "Because you bought " + category : "Because you bought from " + brand);
            ranked.add(new Scored(score, v));
        }
        ranked.sort(Comparator.<Scored>comparingLong(s -> -s.score())
                .thenComparing(s -> (String) s.view().get("title")));
        for (int i = 0; i < Math.min(max, ranked.size()); i++) out.add(ranked.get(i).view());
        return out;
    }
}
