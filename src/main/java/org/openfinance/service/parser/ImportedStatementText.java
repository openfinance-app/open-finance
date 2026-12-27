package org.openfinance.service.parser;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.openfinance.dto.ImportedTransaction;

/** Common statement fields for file imports and bank feeds, before rules or history run. */
public final class ImportedStatementText {
    private static final Pattern SPACE = Pattern.compile("(?U)\\s+");
    private static final Pattern CARD =
            Pattern.compile(
                    "(?i)(?<label>(?:[\\p{L}.-]+ ){0,3}(?:CARTE|CB|CARD)(?: [\\p{L}.-]+){0,2}) "
                            + "(?<details>(?:DU|ON) (?<date>[0-9]{6}) .+)");
    private static final DateTimeFormatter DATE =
            DateTimeFormatter.ofPattern("ddMMuu", Locale.ROOT)
                    .withResolverStyle(ResolverStyle.STRICT);
    private static final Pattern PRICE =
            Pattern.compile(" ([0-9]{1,18}[,.][0-9]{1,4}) ?([a-zA-Z]{3})$");

    private ImportedStatementText() {}

    private record Card(String label, String details) {}

    public static void normalize(ImportedTransaction row) {
        if (blank(row.getPayee()) && !blank(row.getDescription())) {
            rememberRuleText(row);
            row.setPayee(row.getDescription());
        }
        row.useMemoForMissingPayee();
        // Keep the source identity for duplicate detection even if a rule later changes the payee.
        if (row.getOriginalPayee() == null) row.setOriginalPayee(row.getPayee());
        if (row.isTransfer()
                || row.isOfxTransfer()
                || row.isOpeningBalance()
                || row.getInvestmentUnitId() != null
                || row.getInvestmentSecurity() != null
                || row.getInvestmentQuantity() != null) return;

        String source = blank(row.getDescription()) ? row.getPayee() : row.getDescription();
        if (blank(source)) return;
        Card card = parseCard(source, row.getMemo(), row.getAmount(), row.getCurrency());
        if (card != null) {
            boolean separate = card.label().equalsIgnoreCase(compact(source));
            if (separate && card.details().equals(row.getMemo()) && card.label().equals(source))
                return;
            // A separate note belongs to the source. Never discard it to make room for a split.
            if (!separate
                    && !blank(row.getMemo())
                    && !row.getMemo().equalsIgnoreCase(source)
                    && !row.getMemo().equals(card.details())) return;
            rememberRuleText(row);
            row.setRawDescription(separate ? source + " " + row.getMemo() : source);
            if (source.equalsIgnoreCase(row.getPayee())) row.setPayee(card.label());
            row.setDescription(card.label());
            row.setMemo(card.details());
        } else if (blank(row.getMemo())) {
            String fallback = memoOrDescription(null, row.getPayee(), row.getDescription());
            if (!blank(fallback)) {
                rememberRuleText(row);
                row.setMemo(fallback);
            }
        }
    }

    static String memoOrDescription(String memo, String payee, String description) {
        if (!blank(memo)) return memo;
        return !blank(payee) && !payee.equalsIgnoreCase(description) ? description : null;
    }

    /** Compare card purchases across combined labels, structured exports and older bookings. */
    public static String cardDetails(
            String description, String notes, BigDecimal amount, String currency) {
        if (blank(description)) return null;
        Card card = parseCard(description, notes, amount, currency);
        return card == null ? null : card.details();
    }

    private static Card parseCard(String text, String notes, BigDecimal amount, String currency) {
        String statement = compact(text);
        Matcher card = CARD.matcher(statement);
        if (!card.matches()) {
            if (blank(notes)) return null;
            // Some files put the same dated card details in a padded comment column.
            card = CARD.matcher(statement + " " + compact(notes));
            if (!card.matches() || !statement.equalsIgnoreCase(card.group("label"))) return null;
        }
        if (!validDate(card.group("date"))) return null;
        String details = card.group("details");
        Matcher price = PRICE.matcher(details);
        if (amount != null
                && price.find()
                && price.group(2).equalsIgnoreCase(currency)
                && new BigDecimal(price.group(1).replace(',', '.')).compareTo(amount.abs()) == 0) {
            details = details.substring(0, price.start());
        }
        if (details.length() == card.end("date") - card.start("details")) return null;
        return new Card(card.group("label"), details);
    }

    private static void rememberRuleText(ImportedTransaction row) {
        if (row.getLegacyRuleText() == null) {
            row.setLegacyRuleText(new ImportedTransaction.RuleText(row.getPayee(), row.getMemo()));
        }
    }

    private static boolean validDate(String date) {
        try {
            LocalDate.parse(date, DATE);
            return true;
        } catch (DateTimeParseException invalid) {
            return false;
        }
    }

    private static boolean blank(String text) {
        return text == null || text.isBlank();
    }

    private static String compact(String text) {
        return SPACE.matcher(text).replaceAll(" ").trim();
    }
}
