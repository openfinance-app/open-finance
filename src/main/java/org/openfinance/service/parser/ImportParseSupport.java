package org.openfinance.service.parser;

import java.math.BigDecimal;
import java.text.MessageFormat;
import java.util.Locale;
import java.util.Map;
import java.util.MissingResourceException;
import java.util.ResourceBundle;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.openfinance.util.ReportingClock;

/**
 * Shared low-level helpers for the import parsers: charset detection, lenient amount parsing,
 * two-digit-year resolution, accent-insensitive text normalisation, currency-symbol mapping and
 * localised validation messages. Package-private on purpose — these are implementation details of
 * the parser package.
 */
final class ImportParseSupport {

    private ImportParseSupport() {}

    // ------------------------------------------------------------------
    // Charset handling
    // ------------------------------------------------------------------

    static String decode(byte[] bytes) {
        return org.openfinance.util.TextFileDecoder.decode(bytes);
    }

    // ------------------------------------------------------------------
    // Amount parsing
    // ------------------------------------------------------------------

    /**
     * Parse an amount tolerating both US ("1,234.56") and European ("1.234,56" / "1234,56")
     * formats. The right-most separator is treated as the decimal separator; a lone comma is a
     * decimal separator only when followed by one or two digits. Currency symbols ($, €, £) and
     * whitespace (including narrow no-break spaces used by French exports) are stripped.
     *
     * @return the parsed amount, or null when the value is blank or not numeric
     */
    static BigDecimal parseLenientAmount(String amountStr) {
        if (amountStr == null || amountStr.isBlank()) {
            return null;
        }
        try {
            String cleaned =
                    amountStr
                            .replace("$", "")
                            .replace("€", "")
                            .replace("£", "")
                            .replace(" ", "") // ASCII space
                            .replace(" ", "") // no-break space
                            .replace(" ", "") // narrow no-break space (French thousands)
                            .replace(" ", "") // thin space
                            .trim();

            int lastComma = cleaned.lastIndexOf(',');
            int lastDot = cleaned.lastIndexOf('.');
            if (lastComma >= 0 && lastDot >= 0) {
                if (lastComma > lastDot) {
                    // European: 1.234,56
                    cleaned = cleaned.replace(".", "").replace(",", ".");
                } else {
                    // US: 1,234.56
                    cleaned = cleaned.replace(",", "");
                }
            } else if (lastComma >= 0) {
                // Only a well-formed group of three can be a thousands separator. Preserve
                // arbitrary decimal precision (including sub-cent and crypto amounts).
                boolean grouped = cleaned.matches("[+-]?[1-9][0-9]{0,2}(,[0-9]{3})+");
                cleaned = grouped ? cleaned.replace(",", "") : cleaned.replace(",", ".");
            }
            return new BigDecimal(cleaned);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    // ------------------------------------------------------------------
    // Date helpers
    // ------------------------------------------------------------------

    /** Matches a numeric date ending in a two-digit year, e.g. "01/15/95" or "6-1-01". */
    private static final Pattern SHORT_YEAR_DATE =
            Pattern.compile("^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{2})$");

    /**
     * Expand a trailing two-digit year into four digits using a sliding pivot: the year is placed
     * in the current century and rolled back 100 years when that would land it more than one year
     * in the future. Legacy QIF files (the format predates 2000) routinely carry 19xx dates, while
     * Java's {@code yy} pattern would otherwise pin everything to 20xx.
     */
    static String expandTwoDigitYear(String dateStr) {
        if (dateStr == null) {
            return null;
        }
        Matcher m = SHORT_YEAR_DATE.matcher(dateStr.trim());
        if (!m.matches()) {
            return dateStr;
        }
        int yy = Integer.parseInt(m.group(4));
        int currentYear = ReportingClock.today().getYear();
        int year = (currentYear / 100) * 100 + yy;
        if (year > currentYear + 1) {
            year -= 100;
        }
        return m.group(1) + m.group(2) + m.group(3) + m.group(2) + year;
    }

    // ------------------------------------------------------------------
    // Text normalisation
    // ------------------------------------------------------------------

    /** Remove diacritical marks (é → e, ï → i) so header/keyword matching is accent-insensitive. */
    static String stripAccents(String text) {
        if (text == null) {
            return "";
        }
        return java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "");
    }

    /**
     * Normalise a CSV header cell for lookup: accent-stripped, lower-cased (locale-independent),
     * and reduced to alphanumerics so "Bénéficiaire", "beneficiaire" and "BENEFICIAIRE" all match.
     */
    static String normalizeHeaderKey(String header) {
        if (header == null) {
            return "";
        }
        return stripAccents(header).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }

    // ------------------------------------------------------------------
    // Currency symbols
    // ------------------------------------------------------------------

    /**
     * Map a currency symbol or shorthand to an ISO 4217 code. Returns null when the symbol is not
     * recognised. Note: "$" is assumed USD and "CFA" is assumed XOF (West African CFA) — both are
     * ambiguous in theory, but they are the dominant usage in practice.
     */
    static String currencyCodeForSymbol(String symbol) {
        if (symbol == null || symbol.isBlank()) {
            return null;
        }
        return switch (symbol.trim()) {
            case "€" -> "EUR";
            case "$" -> "USD";
            case "£" -> "GBP";
            default -> "CFA".equalsIgnoreCase(symbol.trim()) ? "XOF" : null;
        };
    }

    // ------------------------------------------------------------------
    // Localised validation messages
    // ------------------------------------------------------------------

    private static final Map<String, String> FALLBACK_MESSAGES =
            Map.of(
                    "import.validation.date.required", "Transaction date is required",
                    "import.validation.amount.required", "Transaction amount is required",
                    "import.validation.amount.zero", "Transaction amount cannot be zero",
                    "import.validation.date.future", "Transaction date cannot be in the future",
                    "import.validation.split.mismatch",
                            "Split amounts ({0}) do not match transaction amount ({1})");

    /**
     * Resolve a validation message from {@code i18n/messages*.properties} for the given locale,
     * without depending on a Spring context (parsers are also used standalone in tests).
     */
    static String message(String key, Locale locale, Object... args) {
        Locale effective = locale != null ? locale : Locale.ENGLISH;
        String pattern = null;
        try {
            ResourceBundle bundle =
                    ResourceBundle.getBundle(
                            "i18n.messages",
                            effective,
                            ResourceBundle.Control.getNoFallbackControl(
                                    ResourceBundle.Control.FORMAT_DEFAULT));
            pattern = bundle.getString(key);
        } catch (MissingResourceException e) {
            // fall through to hard-coded English fallback
        }
        if (pattern == null) {
            pattern = FALLBACK_MESSAGES.getOrDefault(key, key);
        }
        return args.length == 0 ? pattern : new MessageFormat(pattern, effective).format(args);
    }
}
