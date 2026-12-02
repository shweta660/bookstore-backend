package com.bookstore;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;

/** Small helpers shared by the controllers. */
final class Util {
    private Util() {}

    /** Parse a positive integer from a JSON number or numeric string, or throw a 400. */
    static long positiveInt(Object v, String field) {
        long n;
        try {
            if (v instanceof Number num) {
                if (num.doubleValue() != Math.rint(num.doubleValue())) throw new NumberFormatException();
                n = num.longValue();
            } else if (v instanceof String s && !s.isBlank()) {
                n = Long.parseLong(s.trim());
            } else {
                throw new NumberFormatException();
            }
        } catch (NumberFormatException e) {
            throw new HttpError(400, field + " must be a positive integer");
        }
        if (n <= 0) throw new HttpError(400, field + " must be a positive integer");
        return n;
    }

    /** True for JSON integers (not 1.5, not strings). */
    static boolean isInt(Object v) {
        return v instanceof Integer || v instanceof Long || v instanceof Short;
    }

    static boolean isNonNegInt(Object v) {
        return isInt(v) && ((Number) v).longValue() >= 0;
    }

    static String str(Map<String, Object> m, String key) {
        Object v = m == null ? null : m.get(key);
        return v instanceof String s ? s : null;
    }

    static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> asMap(Object o) {
        return o instanceof Map<?, ?> ? (Map<String, Object>) o : null;
    }

    static Map<String, Object> body(Map<String, Object> raw) {
        return raw == null ? Map.of() : raw;
    }

    /** Like JS `Number(x) || def`, then clamped to [min, max]. */
    static int intParam(String s, int def, int min, int max) {
        int n = def;
        try {
            if (s != null) {
                int parsed = Integer.parseInt(s.trim());
                if (parsed != 0) n = parsed;
            }
        } catch (NumberFormatException ignored) {
            // fall back to default
        }
        return Math.max(min, Math.min(n, max));
    }

    /** Copy a DB row, turning timestamps into ISO-8601 strings. */
    static Map<String, Object> clean(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        row.forEach((k, v) -> {
            if (v instanceof Timestamp t) out.put(k, t.toInstant().toString());
            else if (v instanceof OffsetDateTime o) out.put(k, o.toInstant().toString());
            else out.put(k, v);
        });
        return out;
    }

    static String deliveryDate(int days) {
        return LocalDate.now(ZoneOffset.UTC).plusDays(days).toString();
    }

    /** A book row plus its tentative delivery date (today + delivery_days). */
    static Map<String, Object> bookView(Map<String, Object> row) {
        Map<String, Object> b = clean(row);
        b.put("estimated_delivery", deliveryDate(((Number) b.get("delivery_days")).intValue()));
        return b;
    }
}
