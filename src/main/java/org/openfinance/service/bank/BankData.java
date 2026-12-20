package org.openfinance.service.bank;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.Currency;
import java.util.HexFormat;
import java.util.Locale;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;

final class BankData {
    private BankData() {}

    static String hash(String... parts) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (String part : parts) {
                byte[] bytes = part == null ? new byte[0] : part.getBytes(StandardCharsets.UTF_8);
                digest.update(Integer.toString(bytes.length).getBytes(StandardCharsets.US_ASCII));
                digest.update((byte) ':');
                digest.update(bytes);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static String required(String value) {
        if (value == null || value.isBlank()) throw new BankSyncException(Code.INVALID_SETUP);
        return value.trim();
    }

    static String text(JsonNode node, String... fields) {
        if (node == null) return null;
        for (String field : fields) {
            String value = node.path(field).asText(null);
            if (value != null && !value.isBlank()) return value.strip();
        }
        return null;
    }

    static String field(JsonNode node, String... fields) {
        String value = text(node, fields);
        if (value == null) throw new BankSyncException(Code.INVALID_DATA);
        return value;
    }

    static JsonNode array(JsonNode node, String... fields) {
        if (node.isArray()) return node;
        for (String field : fields) if (node.path(field).isArray()) return node.get(field);
        throw new BankSyncException(Code.INVALID_DATA);
    }

    /** A symbol, a provider-specific unit or an ISO placeholder is not an account currency. */
    static String currency(String value) {
        if (value != null && value.strip().matches("[a-zA-Z]{3}")) {
            try {
                Currency unit = Currency.getInstance(value.strip().toUpperCase(Locale.ROOT));
                if (unit.getDefaultFractionDigits() >= 0) return unit.getCurrencyCode();
            } catch (IllegalArgumentException ignored) {
                // Keep the account available for another source of currency information.
            }
        }
        return BankState.Remote.UNKNOWN_CURRENCY;
    }

    static BigDecimal money(String value) {
        if (value == null) return null;
        // Jackson can render JSON decimals such as 1000.00 as 1E+3. Bound the exponent
        // before parsing and enforce the digit limits on the resulting amount.
        if (!value.matches("[+-]?\\d{1,26}(?:\\.\\d{1,18})?(?:[eE][+-]?\\d{1,2})?"))
            throw new BankSyncException(Code.INVALID_DATA);
        BigDecimal amount = new BigDecimal(value);
        if (amount.scale() > 18 || amount.precision() - amount.scale() > 26)
            throw new BankSyncException(Code.INVALID_DATA);
        return amount.scale() < 0 ? amount.setScale(0) : amount;
    }

    static LocalDate date(String value) {
        try {
            if (value != null && value.length() >= 10)
                return LocalDate.parse(value.substring(0, 10));
        } catch (DateTimeParseException ignored) {
            // Provider payloads must never appear in errors.
        }
        throw new BankSyncException(Code.INVALID_DATA);
    }

    static Instant instant(String value) {
        if (value == null) return null;
        try {
            return OffsetDateTime.parse(value).toInstant();
        } catch (DateTimeParseException ignored) {
            try {
                // Some providers omit the offset on a UTC timestamp.
                return LocalDateTime.parse(value).toInstant(ZoneOffset.UTC);
            } catch (DateTimeParseException dateOnly) {
                return date(value).atStartOfDay().toInstant(ZoneOffset.UTC);
            }
        }
    }

    /**
     * Names sometimes include a bank name such as Credit Union. Only use "credit" alone as a type.
     */
    static boolean excluded(String type) {
        if (type == null) return false;
        String label = type.strip().toLowerCase(Locale.ROOT);
        return label.equals("credit")
                || label.equals("card")
                || label.matches(
                        ".*(broker|invest|retire|stock|securities|pension|crypto|\\bira\\b|401\\(?k|mortgage|loan|credit[ _-]?card|line of credit|liabilit|debt|insurance|carte de cr[ée]dit|pr[êe]t immobilier).*");
    }
}
