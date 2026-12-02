package com.bookstore;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * End-to-end tests over real HTTP against a real PostgreSQL database (bookstore_test).
 * Mirrors the Node test-suite so both backends are held to the same contract.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "spring.datasource.url=${TEST_DB_URL:jdbc:postgresql://localhost:5432/bookstore_test}",
            "spring.datasource.username=${DB_USER:bookstore}",
            "spring.datasource.password=${DB_PASSWORD:bookstore}"
        })
class ApiIntegrationTest {
    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;

    static final ObjectMapper JSON = new ObjectMapper();
    static final HttpClient HTTP = HttpClient.newHttpClient();
    static final AtomicInteger SEQ = new AtomicInteger();
    static final int YEAR = LocalDate.now(ZoneOffset.UTC).getYear() + 2;

    record Res(int status, JsonNode body) {}

    @BeforeAll
    static void reset(@Autowired JdbcTemplate jdbc, @Autowired DataSeeder seeder) {
        jdbc.execute("TRUNCATE order_items, orders, cart_items, addresses, users, books RESTART IDENTITY CASCADE");
        seeder.seed();
    }

    // ---------- helpers ----------
    Res api(String method, String path, Object body, String token) {
        try {
            HttpRequest.Builder rb = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                    .header("Content-Type", "application/json");
            if (token != null) rb.header("Authorization", "Bearer " + token);
            rb.method(method, body == null ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(body instanceof String s ? s : JSON.writeValueAsString(body)));
            HttpResponse<String> r = HTTP.send(rb.build(), HttpResponse.BodyHandlers.ofString());
            return new Res(r.statusCode(), r.body().isEmpty() ? null : JSON.readTree(r.body()));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    String register(String email) {
        Res r = api("POST", "/api/auth/register", Map.of("email", email, "name", "Test", "password", "password123"), null);
        assertThat(r.status()).isEqualTo(201);
        return r.body().get("token").asText();
    }

    String adminToken() {
        Res r = api("POST", "/api/auth/login", Map.of("email", "admin@bookstore.local", "password", "admin12345"), null);
        assertThat(r.status()).isEqualTo(200);
        return r.body().get("token").asText();
    }

    static String uniq(String p) { return p + SEQ.incrementAndGet() + "@example.com"; }

    long addAddress(String token) {
        Res r = api("POST", "/api/addresses", Map.of("full_name", "Test User", "line1", "1 Main St", "city", "Pune",
                "postal_code", "411001", "country", "IN"), token);
        return r.body().get("id").asLong();
    }

    Map<String, Object> card() {
        return Map.of("number", "4242 4242 4242 4242", "exp_month", 12, "exp_year", YEAR, "cvv", "123");
    }

    JsonNode book(String q) {
        return api("GET", "/api/books?q=" + q.replace(" ", "%20"), null, null).body().get(0);
    }

    Res addToCart(String token, long bookId, int qty) {
        return api("POST", "/api/cart/items", Map.of("book_id", bookId, "quantity", qty), token);
    }

    Res checkout(String token, Map<String, Object> extra) {
        Map<String, Object> body = new java.util.HashMap<>(Map.of("address_id", addAddress(token), "payment_method", "credit_card", "card", card()));
        body.putAll(extra);
        return api("POST", "/api/orders", body, token);
    }

    int points(String token) { return api("GET", "/api/me", null, token).body().get("gift_points").asInt(); }

    // ---------- tests ----------
    @Test void healthAndStorefront() throws Exception {
        assertThat(api("GET", "/health", null, null).body().get("status").asText()).isEqualTo("ok");
        HttpResponse<String> home = HTTP.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/")).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(home.statusCode()).isEqualTo(200);
        assertThat(home.body()).containsIgnoringCase("<html");
        HttpResponse<String> spec = HTTP.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/openapi.yaml")).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(spec.statusCode()).isEqualTo(200);
        assertThat(spec.body()).contains("openapi: 3.");
    }

    @Test void authRegisterDuplicateBadLoginValidationWelcomePoints() {
        String email = uniq("a");
        Res r = api("POST", "/api/auth/register", Map.of("email", email, "name", "A", "password", "password123"), null);
        assertThat(r.body().get("user").get("gift_points").asInt()).isEqualTo(100);
        assertThat(points(r.body().get("token").asText())).isEqualTo(100);
        assertThat(api("POST", "/api/auth/register", Map.of("email", email, "name", "x", "password", "password123"), null).status()).isEqualTo(409);
        assertThat(api("POST", "/api/auth/login", Map.of("email", email, "password", "wrong"), null).status()).isEqualTo(401);
        assertThat(api("POST", "/api/auth/register", Map.of("email", uniq("b"), "name", "x", "password", "short"), null).status()).isEqualTo(400);
        assertThat(api("GET", "/api/me", null, null).status()).isEqualTo(401);
        assertThat(api("GET", "/api/me", null, "garbage").status()).isEqualTo(401);
        assertThat(api("POST", "/api/auth/login", "{not json", null).status()).isEqualTo(400);
    }

    @Test void catalogueListSearchFilterGet404() {
        // Other tests add books, so assert on the seeded titles rather than an exact count.
        assertThat(api("GET", "/api/books?limit=100", null, null).body().findValuesAsText("isbn"))
                .contains("9780441013593", "9780132350884", "9780743273565").hasSizeGreaterThanOrEqualTo(15);
        assertThat(api("GET", "/api/books?category=Technology", null, null).body()).hasSize(4);
        assertThat(api("GET", "/api/books?q=python", null, null).body().get(0).get("title").asText()).isEqualTo("Fluent Python");
        assertThat(api("GET", "/api/books?brand=O'Reilly", null, null).body()).hasSize(2);
        JsonNode first = api("GET", "/api/books", null, null).body().get(0);
        Res one = api("GET", "/api/books/" + first.get("id").asLong(), null, null);
        assertThat(one.status()).isEqualTo(200);
        assertThat(one.body().get("estimated_delivery").asText())
                .isEqualTo(LocalDate.now(ZoneOffset.UTC).plusDays(one.body().get("delivery_days").asInt()).toString());
        assertThat(api("GET", "/api/books/9999", null, null).status()).isEqualTo(404);
        assertThat(api("GET", "/api/books/abc", null, null).status()).isEqualTo(400);
    }

    @Test void categoriesAndBrands() {
        JsonNode cats = api("GET", "/api/categories", null, null).body();
        assertThat(cats.findValuesAsText("name")).containsExactly("Fiction", "History", "Science Fiction", "Technology");
        JsonNode brands = api("GET", "/api/brands?category=Technology", null, null).body();
        assertThat(brands.findValuesAsText("name")).contains("O'Reilly").doesNotContain("Ace");
    }

    @Test void relatedProducts() {
        JsonNode dune = book("Dune");
        JsonNode related = api("GET", "/api/books/" + dune.get("id").asLong() + "/related", null, null).body();
        assertThat(related.size()).isBetween(1, 4);
        for (JsonNode b : related) {
            assertThat(b.get("id").asLong()).isNotEqualTo(dune.get("id").asLong());
            assertThat(b.get("category").asText().equals("Science Fiction") || b.get("brand").asText().equals("Ace")).isTrue();
        }
        assertThat(related.get(0).get("brand").asText()).isEqualTo("Ace");
        assertThat(api("GET", "/api/books/9999/related", null, null).status()).isEqualTo(404);
    }

    @Test void adminOnlyBookManagement() {
        String cust = register(uniq("c"));
        String admin = adminToken();
        Map<String, Object> nb = Map.of("isbn", "adm-1", "title", "New", "author", "Me", "category", "Fiction", "brand", "Indie",
                "price_cents", 500, "stock", 3);
        assertThat(api("POST", "/api/books", nb, null).status()).isEqualTo(401);
        assertThat(api("POST", "/api/books", nb, cust).status()).isEqualTo(403);
        Res created = api("POST", "/api/books", nb, admin);
        assertThat(created.status()).isEqualTo(201);
        assertThat(api("POST", "/api/books", nb, admin).status()).isEqualTo(409);
        assertThat(api("POST", "/api/books", Map.of("isbn", "adm-2", "title", "T", "author", "A", "category", "Fiction", "brand", "B", "price_cents", -1), admin).status()).isEqualTo(400);
        assertThat(api("POST", "/api/books", Map.of("isbn", "adm-3", "title", "T", "author", "A", "category", "Fiction", "brand", "B", "price_cents", 1, "delivery_days", 0), admin).status()).isEqualTo(400);
        long id = created.body().get("id").asLong();
        assertThat(api("PUT", "/api/books/" + id, Map.of("price_cents", 700), admin).body().get("price_cents").asInt()).isEqualTo(700);
        assertThat(api("DELETE", "/api/books/" + id, null, admin).status()).isEqualTo(204);
        assertThat(api("DELETE", "/api/books/" + id, null, admin).status()).isEqualTo(404);
    }

    @Test void cartAddSetRemoveStockLimit() {
        String t = register(uniq("cart"));
        JsonNode b = book("Foundation");
        long id = b.get("id").asLong();
        int price = b.get("price_cents").asInt();
        Res cart = addToCart(t, id, 2);
        assertThat(cart.body().get("total_cents").asInt()).isEqualTo(price * 2);
        assertThat(cart.body().get("items").get(0).get("estimated_delivery").asText()).isNotEmpty();
        assertThat(api("PUT", "/api/cart/items/" + id, Map.of("quantity", 5), t).body().get("items").get(0).get("quantity").asInt()).isEqualTo(5);
        assertThat(api("PUT", "/api/cart/items/" + id, Map.of("quantity", b.get("stock").asInt() + 1), t).status()).isEqualTo(409);
        assertThat(api("PUT", "/api/cart/items/" + book("Neuromancer").get("id").asLong(), Map.of("quantity", 1), t).status()).isEqualTo(404);
        assertThat(addToCart(t, id, b.get("stock").asInt()).status()).isEqualTo(409);
        assertThat(addToCart(t, 9999, 1).status()).isEqualTo(404);
        assertThat(api("DELETE", "/api/cart/items/" + id, null, t).body().get("items")).isEmpty();
    }

    @Test void addressesIsolationAndValidation() {
        String a = register(uniq("ad"));
        String b = register(uniq("ad"));
        assertThat(api("POST", "/api/addresses", Map.of("full_name", "x"), a).status()).isEqualTo(400);
        long id = addAddress(a);
        assertThat(api("GET", "/api/addresses", null, a).body()).hasSize(1);
        assertThat(api("GET", "/api/addresses", null, b).body()).isEmpty();
        assertThat(api("DELETE", "/api/addresses/" + id, null, b).status()).isEqualTo(404);
        assertThat(api("DELETE", "/api/addresses/" + id, null, a).status()).isEqualTo(204);
    }

    @Test void checkoutPaysDecrementsStockClearsCartAwardsPointsMasksCard() {
        String t = register(uniq("buy"));
        JsonNode books = api("GET", "/api/books?category=Technology", null, null).body();
        JsonNode b1 = books.get(0), b2 = books.get(1);
        addToCart(t, b1.get("id").asLong(), 2);
        Res cart = addToCart(t, b2.get("id").asLong(), 1);
        long total = cart.body().get("total_cents").asLong();

        Res order = checkout(t, Map.of());
        assertThat(order.status()).isEqualTo(201);
        JsonNode o = order.body();
        assertThat(o.get("status").asText()).isEqualTo("paid");
        assertThat(o.get("total_cents").asLong()).isEqualTo(total);
        assertThat(o.get("amount_paid_cents").asLong()).isEqualTo(total);
        assertThat(o.get("items")).hasSize(2);
        assertThat(o.get("card_last4").asText()).isEqualTo("4242");
        assertThat(o.get("payment_ref").asText()).startsWith("PAY-");
        assertThat(o.get("shipping_address").get("city").asText()).isEqualTo("Pune");
        assertThat(o.get("cancellable").asBoolean()).isTrue();
        assertThat(o.get("estimated_delivery").asText()).isNotEmpty();
        assertThat(o.toString()).doesNotContain("4242 4242");
        assertThat(o.get("points_earned").asLong()).isEqualTo(total / 100);
        assertThat(points(t)).isEqualTo(100 + (int) (total / 100));
        assertThat(api("GET", "/api/cart", null, t).body().get("items")).isEmpty();
        assertThat(api("GET", "/api/books/" + b1.get("id").asLong(), null, null).body().get("stock").asInt()).isEqualTo(b1.get("stock").asInt() - 2);
    }

    @Test void checkoutValidationAndFailuresChangeNothing() {
        String t = register(uniq("bad"));
        JsonNode b = book("1984");
        addToCart(t, b.get("id").asLong(), 1);
        long addr = addAddress(t);
        java.util.function.Function<Map<String, Object>, Res> post = extra -> {
            Map<String, Object> body = new java.util.HashMap<>(Map.of("address_id", addr));
            body.putAll(extra);
            return api("POST", "/api/orders", body, t);
        };
        assertThat(api("POST", "/api/orders", Map.of("payment_method", "credit_card", "card", card()), t).status()).isEqualTo(400);
        assertThat(api("POST", "/api/orders", Map.of("address_id", 99999, "payment_method", "credit_card", "card", card()), t).status()).isEqualTo(400);
        assertThat(post.apply(Map.of("payment_method", "bitcoin", "card", card())).status()).isEqualTo(400);
        assertThat(post.apply(Map.of("payment_method", "debit_card", "card", Map.of("number", "4242424242424241", "exp_month", 12, "exp_year", YEAR, "cvv", "123"))).status()).isEqualTo(400);
        assertThat(post.apply(Map.of("payment_method", "debit_card", "card", Map.of("number", "4242424242424242", "exp_month", 12, "exp_year", 2020, "cvv", "123"))).status()).isEqualTo(400);
        assertThat(post.apply(Map.of("payment_method", "debit_card", "card", Map.of("number", "4242424242424242", "exp_month", 12, "exp_year", YEAR, "cvv", "1"))).status()).isEqualTo(400);
        assertThat(post.apply(Map.of("payment_method", "credit_card", "card", Map.of("number", "4000000000000002", "exp_month", 12, "exp_year", YEAR, "cvv", "123"))).status()).isEqualTo(402);

        assertThat(api("GET", "/api/cart", null, t).body().get("items")).hasSize(1);
        assertThat(api("GET", "/api/books/" + b.get("id").asLong(), null, null).body().get("stock").asInt()).isEqualTo(b.get("stock").asInt());
        assertThat(api("GET", "/api/orders", null, t).body()).isEmpty();
        assertThat(points(t)).isEqualTo(100);
        assertThat(post.apply(Map.of("payment_method", "debit_card", "card", card())).status()).isEqualTo(201);
    }

    @Test void giftPointsReduceAmountCharged() {
        String t = register(uniq("pts"));
        addToCart(t, book("Pride and Prejudice").get("id").asLong(), 1); // 899
        assertThat(checkout(t, Map.of("points_to_redeem", 101)).status()).isEqualTo(400);
        assertThat(checkout(t, Map.of("points_to_redeem", -1)).status()).isEqualTo(400);
        assertThat(checkout(t, Map.of("points_to_redeem", 90)).status()).isEqualTo(400);
        Res order = checkout(t, Map.of("points_to_redeem", 50));
        assertThat(order.status()).isEqualTo(201);
        assertThat(order.body().get("discount_cents").asInt()).isEqualTo(500);
        assertThat(order.body().get("amount_paid_cents").asInt()).isEqualTo(399);
        assertThat(order.body().get("points_earned").asInt()).isEqualTo(3);
        assertThat(points(t)).isEqualTo(100 - 50 + 3);
    }

    @Test void orderCoveredEntirelyByPointsNeedsNoCard() {
        String t = register(uniq("free"));
        String admin = adminToken();
        JsonNode cheap = api("POST", "/api/books", Map.of("isbn", "cheap-1", "title", "Pamphlet", "author", "X", "category", "Fiction",
                "brand", "Indie", "price_cents", 500, "stock", 5), admin).body();
        addToCart(t, cheap.get("id").asLong(), 1);
        Res order = api("POST", "/api/orders", Map.of("address_id", addAddress(t), "points_to_redeem", 50), t);
        assertThat(order.status()).isEqualTo(201);
        assertThat(order.body().get("payment_method").asText()).isEqualTo("gift_points");
        assertThat(order.body().get("amount_paid_cents").asInt()).isZero();
        assertThat(points(t)).isEqualTo(50);
    }

    @Test void cancelWithin48hRestoresStockAndPoints() {
        String t = register(uniq("can"));
        String other = register(uniq("can"));
        JsonNode b = book("Neuromancer");
        addToCart(t, b.get("id").asLong(), 2);
        JsonNode order = checkout(t, Map.of("points_to_redeem", 20)).body();
        assertThat(api("GET", "/api/books/" + b.get("id").asLong(), null, null).body().get("stock").asInt()).isEqualTo(b.get("stock").asInt() - 2);
        long id = order.get("id").asLong();
        assertThat(api("POST", "/api/orders/" + id + "/cancel", null, other).status()).isEqualTo(404);
        Res c = api("POST", "/api/orders/" + id + "/cancel", null, t);
        assertThat(c.status()).isEqualTo(200);
        assertThat(c.body().get("status").asText()).isEqualTo("cancelled");
        assertThat(c.body().get("refunded_cents").asInt()).isEqualTo(order.get("amount_paid_cents").asInt());
        assertThat(c.body().get("cancellable").asBoolean()).isFalse();
        assertThat(api("GET", "/api/books/" + b.get("id").asLong(), null, null).body().get("stock").asInt()).isEqualTo(b.get("stock").asInt());
        assertThat(points(t)).isEqualTo(100);
        assertThat(api("POST", "/api/orders/" + id + "/cancel", null, t).status()).isEqualTo(409);
    }

    @Test void cancelRefusedAfter48hAndOnceShippedAdminMayOverride() {
        String t = register(uniq("late"));
        String admin = adminToken();
        JsonNode b = book("Dune");
        addToCart(t, b.get("id").asLong(), 1);
        long id = checkout(t, Map.of()).body().get("id").asLong();
        jdbc.update("UPDATE orders SET created_at = now() - interval '49 hours' WHERE id = ?", id);
        Res late = api("POST", "/api/orders/" + id + "/cancel", null, t);
        assertThat(late.status()).isEqualTo(409);
        assertThat(late.body().get("error").asText()).contains("48-hour");
        assertThat(api("GET", "/api/orders/" + id, null, t).body().get("cancellable").asBoolean()).isFalse();
        assertThat(api("PATCH", "/api/orders/" + id + "/status", Map.of("status", "cancelled"), admin).body().get("status").asText()).isEqualTo("cancelled");

        addToCart(t, b.get("id").asLong(), 1);
        long second = checkout(t, Map.of()).body().get("id").asLong();
        api("PATCH", "/api/orders/" + second + "/status", Map.of("status", "shipped"), admin);
        assertThat(api("POST", "/api/orders/" + second + "/cancel", null, t).status()).isEqualTo(409);
    }

    @Test void buyAgainListsPurchasedExcludesCancelled() {
        String t = register(uniq("again"));
        assertThat(api("GET", "/api/orders/buy-again", null, t).body()).isEmpty();
        addToCart(t, book("Dune").get("id").asLong(), 1);
        checkout(t, Map.of());
        addToCart(t, book("Foundation").get("id").asLong(), 1);
        long second = checkout(t, Map.of()).body().get("id").asLong();
        JsonNode again = api("GET", "/api/orders/buy-again", null, t).body();
        assertThat(again.findValuesAsText("title")).containsExactlyInAnyOrder("Dune", "Foundation");
        assertThat(again.get(0).get("in_stock").asBoolean()).isTrue();
        api("POST", "/api/orders/" + second + "/cancel", null, t);
        assertThat(api("GET", "/api/orders/buy-again", null, t).body().findValuesAsText("title")).containsExactly("Dune");
        assertThat(api("GET", "/api/orders/buy-again", null, null).status()).isEqualTo(401);
    }

    @Test void recommendationsPopularThenHistoryBased() {
        String t = register(uniq("reco"));
        JsonNode fresh = api("GET", "/api/recommendations", null, t).body();
        assertThat(fresh.size()).isPositive();
        for (JsonNode b : fresh) assertThat(b.get("reason").asText()).isEqualTo("Popular right now");
        JsonNode dune = book("Dune");
        addToCart(t, dune.get("id").asLong(), 1);
        checkout(t, Map.of());
        JsonNode reco = api("GET", "/api/recommendations?limit=3", null, t).body();
        assertThat(reco).hasSize(3);
        for (JsonNode b : reco) {
            assertThat(b.get("id").asLong()).isNotEqualTo(dune.get("id").asLong());
            assertThat(b.get("category").asText().equals("Science Fiction") || b.get("brand").asText().equals("Ace")).isTrue();
        }
        assertThat(reco.get(0).get("reason").asText()).isNotEmpty();
        assertThat(api("GET", "/api/recommendations", null, null).status()).isEqualTo(401);
    }

    @Test void orderOwnerIsolationAndAdminStatusUpdates() {
        String owner = register(uniq("own"));
        String other = register(uniq("oth"));
        String admin = adminToken();
        addToCart(owner, book("Sapiens").get("id").asLong(), 1);
        long id = checkout(owner, Map.of()).body().get("id").asLong();
        assertThat(api("GET", "/api/orders/" + id, null, owner).status()).isEqualTo(200);
        assertThat(api("GET", "/api/orders/" + id, null, other).status()).isEqualTo(404);
        assertThat(api("GET", "/api/orders", null, other).body()).isEmpty();
        assertThat(api("GET", "/api/orders/" + id, null, admin).status()).isEqualTo(200);
        assertThat(api("PATCH", "/api/orders/" + id + "/status", Map.of("status", "shipped"), owner).status()).isEqualTo(403);
        assertThat(api("PATCH", "/api/orders/" + id + "/status", Map.of("status", "bogus"), admin).status()).isEqualTo(400);
        assertThat(api("PATCH", "/api/orders/" + id + "/status", Map.of("status", "shipped"), admin).body().get("status").asText()).isEqualTo("shipped");
    }

    @Test void insufficientStockRollsBack() {
        String t = register(uniq("race"));
        JsonNode b = book("The Left Hand of Darkness");
        addToCart(t, b.get("id").asLong(), 3);
        jdbc.update("UPDATE books SET stock = 1 WHERE id = ?", b.get("id").asLong()); // someone else bought it meanwhile
        assertThat(checkout(t, Map.of()).status()).isEqualTo(409);
        assertThat(api("GET", "/api/cart", null, t).body().get("items").get(0).get("quantity").asInt()).isEqualTo(3);
        assertThat(points(t)).isEqualTo(100);
        jdbc.update("UPDATE books SET stock = 9 WHERE id = ?", b.get("id").asLong());
    }

    @Test void concurrentCheckoutsCannotOversellLastCopy() throws Exception {
        String admin = adminToken();
        JsonNode last = api("POST", "/api/books", Map.of("isbn", "last-1", "title", "Last Copy", "author", "Z", "category", "Fiction",
                "brand", "Indie", "price_cents", 100, "stock", 1), admin).body();
        String a = register(uniq("c1")), b = register(uniq("c2"));
        // Both carts are valid at add time (stock = 1); only one checkout may win.
        assertThat(addToCart(a, last.get("id").asLong(), 1).status()).isEqualTo(201);
        assertThat(addToCart(b, last.get("id").asLong(), 1).status()).isEqualTo(201);
        long addrA = addAddress(a), addrB = addAddress(b);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        var go = new java.util.concurrent.CountDownLatch(1);
        var fa = pool.submit(() -> { go.await(); return api("POST", "/api/orders", Map.of("address_id", addrA, "payment_method", "credit_card", "card", card()), a).status(); });
        var fb = pool.submit(() -> { go.await(); return api("POST", "/api/orders", Map.of("address_id", addrB, "payment_method", "credit_card", "card", card()), b).status(); });
        go.countDown();
        List<Integer> statuses = List.of(fa.get(), fb.get());
        pool.shutdown();
        assertThat(statuses).containsExactlyInAnyOrder(201, 409);
        assertThat(api("GET", "/api/books/" + last.get("id").asLong(), null, null).body().get("stock").asInt()).isZero();
    }

    @Test void unknownRoutesReturnJson404() {
        Res r = api("GET", "/nope", null, null);
        assertThat(r.status()).isEqualTo(404);
        assertThat(r.body().get("error").asText()).isEqualTo("Route not found");
    }
}
