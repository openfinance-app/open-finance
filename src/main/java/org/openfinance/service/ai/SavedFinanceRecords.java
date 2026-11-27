package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.InsightResponse;
import org.openfinance.dto.RecurringTransactionResponse;
import org.openfinance.entity.RecurringTransaction;
import org.openfinance.exception.ExchangeRateUnavailableException;
import org.openfinance.service.DefaultCurrencyProvider;
import org.openfinance.service.ExchangeRateService;
import org.openfinance.service.InsightLocalization;
import org.openfinance.service.InsightService;
import org.openfinance.service.RecurringTransactionService;
import org.openfinance.util.ReportingClock;
import org.springframework.stereotype.Service;

/** Read the same localized alerts and recurring expense schedules shown in the application. */
@Service
@RequiredArgsConstructor
public class SavedFinanceRecords {
    private final InsightService insights;
    private final InsightLocalization localization;
    private final RecurringTransactionService recurring;
    private final ExchangeRateService rates;
    private final DefaultCurrencyProvider currencies;
    private final ObjectMapper mapper;

    private record Selection(List<JsonNode> entries, int activeCount, Set<String> names) {}

    public ConversationLedger read(Long userId, Locale locale, LedgerQuery query) {
        Selection selection =
                query.focus() == LedgerQuery.Section.INSIGHTS
                        ? alerts(userId, locale, query)
                        : bills(userId, locale, query);
        List<JsonNode> entries = selection.entries();
        StringBuilder text =
                new StringBuilder()
                        .append(query.focus().toolName())
                        .append(" — ")
                        .append(entries.size())
                        .append(" matching of ")
                        .append(selection.activeCount())
                        .append(" ")
                        .append(
                                query.focus() == LedgerQuery.Section.INSIGHTS
                                        ? query.filters().getOrDefault("status", "active")
                                        : "active")
                        .append(" records as of ")
                        .append(ReportingClock.today())
                        .append('.');
        if (query.subject() != null || query.start() != null) {
            text.append(" Filtered by ");
            if (query.subject() != null)
                text.append("name ")
                        .append(mapper.valueToTree(query.subject()).toString())
                        .append(' ');
            if (query.start() != null)
                text.append(query.start()).append(" through ").append(query.end());
            text.append(". Use empty arguments to list all active records.");
        }
        boolean alternatives =
                entries.isEmpty() && query.subject() != null && !selection.names().isEmpty();
        if (alternatives) {
            text.append(" Available names in this period include ")
                    .append(mapper.valueToTree(selection.names()).toString())
                    .append(". Retry with a relevant name from this list.");
        }
        if (query.focus() == LedgerQuery.Section.RECURRING_BILLS) {
            text.append(" For a saved alert, read insights.");
        } else {
            text.append(
                    " For a bill amount or next due date, call recurring_bills with the payee name or empty arguments to list all bills.");
        }
        for (JsonNode entry : entries) text.append('\n').append(entry);
        return new ConversationLedger(text.toString(), List.of(), List.copyOf(entries));
    }

    private Selection alerts(Long userId, Locale locale, LedgerQuery query) {
        List<JsonNode> result = new ArrayList<>();
        Set<String> names = new LinkedHashSet<>();
        String status = query.filters().getOrDefault("status", "active");
        List<InsightResponse> active =
                "active".equals(status)
                        ? insights.getInsights(userId)
                        : insights.getInsightHistory(userId).stream()
                                .filter(
                                        i ->
                                                !"dismissed".equals(status)
                                                        || Boolean.TRUE.equals(i.getDismissed()))
                                .toList();
        for (InsightResponse saved : active) {
            if (!inPeriod(saved.getCreatedAt().toLocalDate(), query)) continue;
            InsightResponse alert = localization.localize(saved, locale);
            suggest(names, alert.getTitle());
            if (!matches(query, alert.getTitle(), alert.getDescription(), alert.getType().name()))
                continue;
            result.add(
                    mapper.createObjectNode()
                            .put("id", alert.getId())
                            .put("title", alert.getTitle())
                            .put("description", alert.getDescription())
                            .put("type", alert.getType().name())
                            .put("priority", alert.getPriority().name())
                            .put("dismissed", Boolean.TRUE.equals(alert.getDismissed()))
                            .put("createdAt", alert.getCreatedAt().toString()));
        }
        return new Selection(result, active.size(), names);
    }

    private Selection bills(Long userId, Locale locale, LedgerQuery query) {
        String base = currencies.resolveForUser(userId);
        DateTimeFormatter dateFormat =
                DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale);
        String type = query.filters().getOrDefault("type", "expense");
        List<RecurringTransactionResponse> active =
                recurring.getActiveRecurringTransactions(userId).stream()
                        .filter(
                                b ->
                                        ("all".equals(type)
                                                        || b.getType()
                                                                .name()
                                                                .equalsIgnoreCase(type))
                                                && !Boolean.TRUE.equals(b.getIsEnded()))
                        .sorted(
                                Comparator.comparing(
                                                RecurringTransactionResponse::getNextOccurrence,
                                                Comparator.nullsLast(Comparator.naturalOrder()))
                                        .thenComparing(RecurringTransactionResponse::getId))
                        .toList();
        List<JsonNode> result = new ArrayList<>();
        Set<String> names = new LinkedHashSet<>();
        for (RecurringTransactionResponse bill : active) {
            List<LocalDate> dates = query.start() == null ? List.of() : occurrences(bill, query);
            if (query.start() != null && dates.isEmpty()) continue;
            suggest(
                    names,
                    bill.getPayee() == null || bill.getPayee().isBlank()
                            ? bill.getDescription()
                            : bill.getPayee());
            if (!matches(
                    query,
                    bill.getDescription(),
                    bill.getPayee(),
                    bill.getCategoryName(),
                    bill.getAccountName())) continue;
            BigDecimal monthly =
                    InsightService.toMonthlyAmount(bill.getAmount(), bill.getFrequency());
            ObjectNode row =
                    mapper.createObjectNode()
                            .put("id", bill.getId())
                            .put("type", bill.getType().name())
                            .put("notes", bill.getNotes())
                            .put("toAccount", bill.getToAccountName())
                            .put("description", bill.getDescription())
                            .put("payee", bill.getPayee())
                            .put("account", bill.getAccountName())
                            .put("category", bill.getCategoryName())
                            .put("amount", bill.getAmount().toPlainString())
                            .put("currency", bill.getCurrency())
                            .put("frequency", bill.getFrequency().name())
                            .put("monthlyEquivalent", monthly.toPlainString());
            if (query.start() != null)
                dates.stream()
                        .map(LocalDate::toString)
                        .forEach(row.putArray("scheduledDates")::add);
            LocalDate due = bill.getNextOccurrence();
            if (due == null) row.putNull("nextDue");
            else row.put("nextDue", due.toString()).put("nextDueDisplay", dateFormat.format(due));
            if (bill.getEndDate() != null) row.put("endDate", bill.getEndDate().toString());
            row.put("baseCurrency", base);
            try {
                BigDecimal converted =
                        bill.getCurrency().equals(base)
                                ? monthly
                                : rates.convert(monthly, bill.getCurrency(), base);
                row.put("monthlyEquivalentInBase", converted.toPlainString());
            } catch (ExchangeRateUnavailableException missingRate) {
                row.putNull("monthlyEquivalentInBase");
            }
            result.add(row);
        }
        return new Selection(result, active.size(), names);
    }

    private List<LocalDate> occurrences(RecurringTransactionResponse bill, LedgerQuery query) {
        LocalDate next = bill.getNextOccurrence();
        if (next == null) return List.of();
        LocalDate end =
                bill.getEndDate() != null && bill.getEndDate().isBefore(query.end())
                        ? bill.getEndDate()
                        : query.end();
        if (end.isBefore(query.start()) || next.isAfter(end)) return List.of();
        long days = ChronoUnit.DAYS.between(next, query.start());
        long months =
                ChronoUnit.MONTHS.between(YearMonth.from(next), YearMonth.from(query.start()));
        long skip =
                switch (bill.getFrequency()) {
                    case DAILY -> days;
                    case WEEKLY -> days / 7;
                    case BIWEEKLY -> days / 14;
                    case MONTHLY -> months;
                    case QUARTERLY -> months / 3;
                    case YEARLY -> months / 12;
                };
        int anchor = bill.getAnchorDay() == null ? next.getDayOfMonth() : bill.getAnchorDay();
        LocalDate date =
                RecurringTransaction.advance(next, bill.getFrequency(), anchor, Math.max(0, skip));
        List<LocalDate> matches = new ArrayList<>();
        while (!date.isAfter(end)) {
            if (!date.isBefore(query.start())) matches.add(date);
            date = RecurringTransaction.advance(date, bill.getFrequency(), anchor, 1);
        }
        return matches;
    }

    private boolean inPeriod(LocalDate date, LedgerQuery query) {
        return query.start() == null
                || (date != null && !date.isBefore(query.start()) && !date.isAfter(query.end()));
    }

    private boolean matches(LedgerQuery query, String... values) {
        if (query.subject() == null) return true;
        String subject = query.subject().toLowerCase(Locale.ROOT);
        String record =
                Arrays.stream(values)
                        .filter(Objects::nonNull)
                        .collect(Collectors.joining(" "))
                        .toLowerCase(Locale.ROOT);
        if (record.contains(subject)) return true;
        List<String> terms =
                Arrays.stream(subject.split("[^\\p{L}\\p{N}]+")).filter(t -> !t.isEmpty()).toList();
        return !terms.isEmpty() && terms.stream().allMatch(record::contains);
    }

    private void suggest(Set<String> names, String name) {
        if (names.size() < 8 && name != null && !name.isBlank()) names.add(name);
    }
}
