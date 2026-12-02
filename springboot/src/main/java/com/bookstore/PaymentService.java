package com.bookstore;

import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.stereotype.Service;

/**
 * Business rules for the loyalty programme plus a simulated payment gateway.
 * The full card number and CVV are validated but never stored or logged; only the last four digits are kept.
 */
@Service
public class PaymentService {
    public static final int POINT_VALUE_CENTS = 10; // redeeming 1 gift point takes 10 cents off
    public static final int WELCOME_POINTS = 100;
    public static final long CANCEL_WINDOW_HOURS = 48;
    public static final List<String> PAYMENT_METHODS = List.of("credit_card", "debit_card");
    public static final String DECLINED_TEST_CARD = "4000000000000002";

    public record Charge(String reference, String last4) {}

    private final SecureRandom random = new SecureRandom();

    static boolean luhnValid(String digits) {
        int sum = 0;
        for (int i = 0; i < digits.length(); i++) {
            int d = digits.charAt(digits.length() - 1 - i) - '0';
            if (i % 2 == 1) {
                d *= 2;
                if (d > 9) d -= 9;
            }
            sum += d;
        }
        return sum % 10 == 0;
    }

    public Charge charge(String method, Map<String, Object> card) {
        return charge(method, card, OffsetDateTime.now(ZoneOffset.UTC));
    }

    Charge charge(String method, Map<String, Object> card, OffsetDateTime now) {
        if (method == null || !PAYMENT_METHODS.contains(method)) {
            throw new HttpError(400, "payment_method must be one of: " + String.join(", ", PAYMENT_METHODS));
        }
        Map<String, Object> c = card == null ? Map.of() : card;
        String number = Objects.toString(c.get("number"), "").replaceAll("[\\s-]", "");
        if (!number.matches("^\\d{13,19}$") || !luhnValid(number)) throw new HttpError(400, "Invalid card number");

        Object month = c.get("exp_month");
        Object year = c.get("exp_year");
        if (!Util.isInt(month) || !Util.isInt(year)
                || ((Number) month).intValue() < 1 || ((Number) month).intValue() > 12) {
            throw new HttpError(400, "exp_month (1-12) and exp_year are required");
        }
        long expiry = ((Number) year).longValue() * 12 + ((Number) month).longValue();
        long current = now.getYear() * 12L + now.getMonthValue();
        if (expiry < current) throw new HttpError(400, "Card has expired");
        if (!Objects.toString(c.get("cvv"), "").matches("^\\d{3,4}$")) throw new HttpError(400, "Invalid CVV");

        if (DECLINED_TEST_CARD.equals(number)) throw new HttpError(402, "Card declined");

        byte[] bytes = new byte[6];
        random.nextBytes(bytes);
        return new Charge("PAY-" + HexFormat.of().withUpperCase().formatHex(bytes), number.substring(number.length() - 4));
    }
}
