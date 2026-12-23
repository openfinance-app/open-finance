package org.openfinance.service.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.AccountResponse;
import org.openfinance.dto.AmountCurrencyMode;
import org.openfinance.dto.BudgetHistoryEntry;
import org.openfinance.dto.BudgetHistoryResponse;
import org.openfinance.dto.BudgetProgressResponse;
import org.openfinance.dto.RepaymentPreviewResponse;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.Budget;
import org.openfinance.entity.Category;
import org.openfinance.entity.Liability;
import org.openfinance.entity.NetWorth;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.ExchangeRateUnavailableException;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.service.AccountService;
import org.openfinance.service.BudgetService;
import org.openfinance.service.CashFlowLines;
import org.openfinance.service.DashboardService;
import org.openfinance.service.DefaultCurrencyProvider;
import org.openfinance.service.ExchangeRateService;
import org.openfinance.service.LiabilityService;
import org.openfinance.service.NetWorthService;
import org.openfinance.util.AmountComparison;
import org.openfinance.util.LoanPaymentDates;
import org.openfinance.util.ReportingClock;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Builds typed, dated financial facts which the application can safely render by identity. */
@Service
@Transactional(readOnly = true)
@RequiredArgsConstructor
@Slf4j
public class FinancialContextBuilder {
    private final AccountService accountService;
    private final CategoryRepository categoryRepository;
    private final TransactionRepository transactionRepository;
    private final TransactionSplitRepository transactionSplitRepository;
    private final AssetRepository assetRepository;
    private final LiabilityRepository liabilityRepository;
    private final LiabilityService liabilityService;
    private final BudgetRepository budgetRepository;
    private final NetWorthService netWorthService;
    private final ExchangeRateService exchangeRateService;
    private final MessageSource messageSource;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final BudgetService budgetService;
    private final DashboardService dashboardService;
    private final ObjectMapper objectMapper;
    private final SavedFinanceRecords savedRecords;
    private final TransactionLedgerSearch transactionSearch;
    private final FinancialReportsLedger reports;

    public String buildContext(Long userId) {
        return buildContext(userId, LocaleContextHolder.getLocale());
    }

    public String buildContext(Long userId, Locale locale) {
        return build(userId, locale, true);
    }

    public String buildMinimalContext(Long userId) {
        return buildMinimalContext(userId, LocaleContextHolder.getLocale());
    }

    public String buildMinimalContext(Long userId, Locale locale) {
        return build(userId, locale, false);
    }

    private FinancialFact readFact(String line) {
        try {
            return objectMapper.readValue(line.substring(7), FinancialFact.class);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Invalid financial fact", ex);
        }
    }

    private void appendNamedCategory(
            StringBuilder selected,
            Long userId,
            Locale locale,
            String subject,
            String currency,
            LocalDate start,
            LocalDate end,
            Long accountId) {
        List<Category> categories = categoryRepository.findByUserId(userId);
        List<Category> matching =
                categories.stream()
                        .filter(
                                c ->
                                        List.of(Locale.ENGLISH, Locale.FRENCH).stream()
                                                .anyMatch(
                                                        language ->
                                                                sameName(
                                                                        categoryName(c, language),
                                                                        subject)))
                        .toList();
        if (matching.size() != 1) return;
        String period = start + " / " + end;
        try {
            List<Transaction> transactions = periodTransactions(userId, start, end, accountId);

            List<Long> transactionIds =
                    transactions.stream().map(Transaction::getId).filter(Objects::nonNull).toList();
            Map<Long, List<TransactionSplit>> splits =
                    transactionIds.isEmpty()
                            ? Map.of()
                            : transactionSplitRepository
                                    .findByTransactionIdIn(transactionIds)
                                    .stream()
                                    .collect(
                                            Collectors.groupingBy(
                                                    TransactionSplit::getTransactionId));
            Category category = matching.getFirst();
            Set<Long> categoryIds = descendants(category, categories);
            BigDecimal income =
                    categoryTotal(
                            transactions, splits, categoryIds, TransactionType.INCOME, currency);
            BigDecimal expenses =
                    categoryTotal(
                            transactions, splits, categoryIds, TransactionType.EXPENSE, currency);
            String id = "requested.category." + category.getId();
            String name = categoryName(category, locale);
            fact(
                    selected,
                    id + ".income",
                    "categoryIncome",
                    income,
                    currency,
                    period,
                    name,
                    locale);
            fact(
                    selected,
                    id + ".expenses",
                    "categoryExpenses",
                    expenses,
                    currency,
                    period,
                    name,
                    locale);
            fact(
                    selected,
                    id + ".net",
                    "categoryNet",
                    income.subtract(expenses),
                    currency,
                    period,
                    name,
                    locale);
        } catch (RuntimeException ex) {
            selected.append("The requested category totals are unavailable.\n");
        }
    }

    private BigDecimal categoryTotal(
            List<Transaction> transactions,
            Map<Long, List<TransactionSplit>> splits,
            Set<Long> categoryIds,
            TransactionType type,
            String currency) {
        BigDecimal amount = BigDecimal.ZERO;
        for (Transaction transaction : transactions) {
            if (Boolean.TRUE.equals(transaction.getIsDeleted())
                    || !transaction.isCashMovement()
                    || transaction.getTransferId() != null) continue;
            List<TransactionSplit> lines =
                    transaction.getId() == null
                            ? List.of()
                            : splits.getOrDefault(transaction.getId(), List.of());
            if (lines.isEmpty()) {
                if (transaction.getType() == type
                        && categoryIds.contains(transaction.getCategoryId())) {
                    amount =
                            amount.add(
                                    inBaseCurrency(
                                            transaction.getAmount(),
                                            transaction.getCurrency(),
                                            currency,
                                            transaction.getDate()));
                }
            } else {
                for (TransactionSplit line : lines) {
                    if (!line.isTransfer()
                            && line.directionOr(transaction.getType()) == type
                            && categoryIds.contains(line.getCategoryId())) {
                        amount =
                                amount.add(
                                        inBaseCurrency(
                                                line.getAmount(),
                                                transaction.getCurrency(),
                                                currency,
                                                transaction.getDate()));
                    }
                }
            }
        }
        return amount;
    }

    private boolean sameName(String name, String subject) {
        return name != null
                && subject != null
                && !subject.isBlank()
                && name.strip().equalsIgnoreCase(subject.strip());
    }

    private String categoryName(Category category, Locale locale) {
        return category.getNameKey() == null
                ? category.getName()
                : messageSource.getMessage(category.getNameKey(), null, category.getName(), locale);
    }

    private Set<Long> descendants(Category parent, List<Category> categories) {
        Set<Long> ids = new HashSet<>();
        ids.add(parent.getId());
        boolean changed;
        do {
            changed = false;
            for (Category category : categories)
                if (ids.contains(category.getParentId())) changed |= ids.add(category.getId());
        } while (changed);
        return ids;
    }

    /** Executes the same read-only tool for the built-in assistant and external MCP clients. */
    public ConversationLedger lookup(Long userId, Locale locale, LedgerQuery query, boolean full) {
        if (query.focus() == LedgerQuery.Section.NONE) return new ConversationLedger("", List.of());
        switch (query.focus()) {
            case INSIGHTS, RECURRING_BILLS, TRANSACTIONS, FINANCIAL_HISTORY, PROPERTY_PORTFOLIO -> {
                if (!full)
                    return new ConversationLedger(
                            "Detailed records are disabled for this request.", List.of());
                return switch (query.focus()) {
                    case TRANSACTIONS -> transactionSearch.search(userId, locale, query);
                    case FINANCIAL_HISTORY -> reports.history(userId, query);
                    case PROPERTY_PORTFOLIO -> reports.portfolio(userId, query);
                    default -> savedRecords.read(userId, locale, query);
                };
            }
            default -> {}
        }
        StringBuilder records = new StringBuilder();
        String currency = defaultCurrencyProvider.resolveForUser(userId);
        switch (query.focus()) {
            case OVERVIEW -> {
                if (query.start() == null) records.append(build(userId, locale, full));
                else if (!query.end().isBefore(ReportingClock.today())) {
                    if (!query.start().isAfter(ReportingClock.today()))
                        appendNetWorth(records, userId, currency, locale);
                } else appendHistoricalNetWorth(records, userId, query, currency, locale);
            }
            case ACCOUNTS -> appendAccounts(
                    records,
                    userId,
                    locale,
                    currency,
                    full ? query.filters().getOrDefault("status", "active") : "active",
                    query.subject(),
                    full);
            case BUDGETS -> {
                if (full && query.start() != null) appendBudgetHistory(records, userId, query);
                else if (full) appendBudgets(records, userId, locale, query.subject());
            }
            case HOLDINGS -> {
                appendNetWorth(records, userId, currency, locale);
                if (full) appendHoldings(records, userId, locale, query.subject());
            }
            default -> {
                /* The dated tools are populated below. */
            }
        }
        return forChat(userId, locale, query, records.toString(), full);
    }

    public ConversationLedger forChat(
            Long userId, Locale locale, LedgerQuery query, String snapshot, boolean full) {
        LocalDate today = ReportingClock.today();
        LocalDate start = query.start() == null ? today.withDayOfMonth(1) : query.start();
        LocalDate end = query.end() == null ? today : query.end();
        String currency = defaultCurrencyProvider.resolveForUser(userId);
        StringBuilder period = new StringBuilder();
        if (end.isAfter(today)) {
            period.append("The requested end date is in the future. Recorded activity ends on ")
                    .append(today)
                    .append(".\n");
            end = today;
        }
        boolean current = start.equals(today.withDayOfMonth(1)) && end.equals(today);
        if (!current
                && (query.focus() == LedgerQuery.Section.ACCOUNTS
                        || query.focus() == LedgerQuery.Section.HOLDINGS))
            period.append(
                    "These are current positions. Use financial_history for dated observations.\n");
        if (!start.isAfter(end)) {
            switch (query.focus()) {
                case OVERVIEW, SPENDING, BUDGETS -> {
                    if (query.focus() != LedgerQuery.Section.OVERVIEW || query.start() != null)
                        appendCashFlow(
                                period, userId, currency, locale, start, end, query.accountId());
                    if (full) {
                        appendCategorySpending(
                                period, userId, locale, currency, start, end, query.accountId());
                        if (query.subject() != null) {
                            appendNamedCategory(
                                    period,
                                    userId,
                                    locale,
                                    query.subject(),
                                    currency,
                                    start,
                                    end,
                                    query.accountId());
                        }
                        if (query.focus() == LedgerQuery.Section.SPENDING
                                || query.subject() != null)
                            appendPayeeActivity(
                                    period,
                                    userId,
                                    locale,
                                    query.subject(),
                                    currency,
                                    start,
                                    end,
                                    query.accountId());
                    }
                }
                default -> {}
            }
        }
        return conversationRecords(period + snapshot, query);
    }

    private ConversationLedger conversationRecords(String data, LedgerQuery query) {
        StringBuilder named = new StringBuilder();
        List<String> payments = new ArrayList<>();
        StringBuilder focused = new StringBuilder();
        StringBuilder remaining = new StringBuilder();
        List<FinancialFact> facts = new ArrayList<>();
        List<JsonNode> entries = new ArrayList<>();
        for (String line : data.lines().toList()) {
            if (line.equals("[VERIFIED_FINANCIAL_DATA]") || line.equals("[DETAILS]")) continue;
            if (!line.startsWith("[FACT] ")) {
                if (line.startsWith("[ENTRY] ")) {
                    String json = line.substring(8);
                    try {
                        JsonNode entry = objectMapper.readTree(json);
                        entries.add(entry);
                        if ("monthlyDebtPayment".equals(entry.path("record").asText())
                                && FinancialReportsLedger.matches(
                                        entry.path("name").asText(), query.subject()))
                            payments.add(json);
                        else remaining.append(json).append('\n');
                    } catch (JsonProcessingException ex) {
                        throw new IllegalStateException("Invalid financial record", ex);
                    }
                } else remaining.append(line).append('\n');
                continue;
            }
            FinancialFact fact = readFact(line);
            facts.add(fact);
            StringBuilder output = remaining;
            if (sameName(fact.entity(), query.subject())
                    || (fact.rankLabel() != null && query.focus() == LedgerQuery.Section.ACCOUNTS))
                output = named;
            else if (query.prioritizes(fact.id())) output = focused;
            if (fact.rankLabel() != null) output.append(fact.rankLabel()).append(" — ");
            output.append(fact.label());
            if (!fact.entity().isBlank())
                output.append(" — ").append(objectMapper.valueToTree(fact.entity()).toString());
            if (fact.type() != null) output.append(" (").append(fact.type()).append(')');
            output.append(": ").append(fact.amount()).append(' ').append(fact.currency());
            if (fact.baseCurrency() != null && !fact.baseCurrency().equals(fact.currency())) {
                if (fact.baseAmount() == null) output.append(" (conversion unavailable)");
                else {
                    output.append(" = ")
                            .append(fact.baseAmount())
                            .append(' ')
                            .append(fact.baseCurrency());
                }
            }
            output.append(" (").append(fact.period()).append(")\n");
        }
        String records = named.append(focused).append(remaining).toString();
        if (!payments.isEmpty())
            records =
                    String.join(
                            "\n",
                            ConversationLedger.interleave(
                                    List.of(payments, records.lines().toList())));
        return new ConversationLedger(records, List.copyOf(facts), List.copyOf(entries));
    }

    private void appendCategorySpending(
            StringBuilder leading,
            Long userId,
            Locale locale,
            String currency,
            LocalDate start,
            LocalDate end,
            Long accountId) {
        String period = start + " / " + end;
        try {
            Map<String, BigDecimal> totals =
                    accountId == null
                            ? dashboardService.getSpendingByCategory(userId, start, end)
                            : dashboardService.getSpendingByCategory(userId, start, end, accountId);
            if (totals.isEmpty()) {
                leading.append("No spending recorded for ").append(period).append(".\n");
                return;
            }
            Map<String, String> labels = new HashMap<>();
            for (Category category : categoryRepository.findByUserId(userId)) {
                labels.put("Category_" + category.getId(), categoryName(category, locale));
            }
            labels.put(
                    "Uncategorized",
                    messageSource.getMessage("category.uncategorized", null, locale));
            for (Map.Entry<String, BigDecimal> entry : totals.entrySet()) {
                fact(
                        leading,
                        "spending." + entry.getKey(),
                        "categoryExpenses",
                        entry.getValue(),
                        currency,
                        period,
                        labels.getOrDefault(entry.getKey(), entry.getKey()),
                        locale);
            }
        } catch (RuntimeException ex) {
            leading.append("Spending by category unavailable for ").append(period).append(".\n");
        }
    }

    private String build(Long userId, Locale locale, boolean full) {
        StringBuilder context = new StringBuilder("[VERIFIED_FINANCIAL_DATA]\n");
        String currency = defaultCurrencyProvider.resolveForUser(userId);
        appendAccounts(context, userId, locale, currency, "active", null, full);
        appendNetWorth(context, userId, currency, locale);
        LocalDate today = ReportingClock.today();
        appendCashFlow(context, userId, currency, locale, today.withDayOfMonth(1), today, null);
        context.append("[DETAILS]\n");
        if (full) appendBudgets(context, userId, locale, null);
        if (full) {
            appendTransactions(context, userId, locale, today.minusMonths(3), today);
            appendHoldings(context, userId, locale, null);
        }
        return context.toString();
    }

    private void appendAccounts(
            StringBuilder context,
            Long userId,
            Locale locale,
            String currency,
            String status,
            String subject,
            boolean full) {
        LocalDate today = ReportingClock.today();
        List<AccountResponse> accounts;
        try {
            accounts =
                    ("active".equals(status)
                                    ? accountService.getAccountsByUserId(userId)
                                    : accountService.getAccountsByUserIdWithFilter(
                                            userId, "closed".equals(status) ? false : null))
                            .stream()
                                    .sorted(AmountComparison.comparator(this::baseBalance, false))
                                    .toList();
            if ("active".equals(status)) {
                appendAccountTotal(context, accounts, currency, locale);
                if (full) appendLiquidity(context, accounts, currency, locale);
            }
        } catch (ExchangeRateUnavailableException missingHoldingRate) {
            accounts = List.of();
            context.append("Account valuations unavailable: a holding could not be converted.\n");
        }
        BigDecimal lowest = accounts.isEmpty() ? null : baseBalance(accounts.getLast());
        BigDecimal highest = lowest == null ? null : baseBalance(accounts.getFirst());
        for (AccountResponse account : accounts) {
            if (!FinancialReportsLedger.matches(account.getName(), subject)) continue;
            if (full)
                LedgerRows.append(
                        context,
                        LedgerRows.row(
                                "account",
                                "id",
                                account.getId(),
                                "name",
                                account.getName(),
                                "active",
                                account.getIsActive(),
                                "institution",
                                account.getInstitution() == null
                                        ? null
                                        : account.getInstitution().getName(),
                                "currency",
                                account.getCurrency(),
                                "cashBalance",
                                account.getOwnBalance(),
                                "holdingsValue",
                                account.getHoldingsValue(),
                                "type",
                                account.getType()));
            BigDecimal baseBalance = baseBalance(account);
            appendFact(
                    context,
                    new FinancialFact(
                            "account." + account.getId(),
                            messageSource.getMessage("ai.fact.accountBalance", null, locale),
                            FinancialFact.decimalAmount(
                                    account.getBalance(), account.getCurrency()),
                            account.getCurrency(),
                            today.toString(),
                            account.getName(),
                            account.getType() == null ? null : account.getType().name(),
                            baseBalance == null
                                    ? null
                                    : FinancialFact.decimalAmount(baseBalance, currency),
                            currency,
                            accountRankLabel(baseBalance, highest, lowest, currency, locale)));
        }
    }

    private void appendLiquidity(
            StringBuilder context, List<AccountResponse> accounts, String currency, Locale locale) {
        BigDecimal available = BigDecimal.ZERO, locked = BigDecimal.ZERO;
        for (AccountResponse account : accounts) {
            BigDecimal value = baseBalance(account);
            if (value == null) {
                context.append("Capital totals unavailable due to missing currency conversion.\n");
                return;
            }
            if (account.getType() == AccountType.LOCKED_SAVINGS) locked = locked.add(value);
            else available = available.add(value);
        }
        BigDecimal total = available.add(locked);
        if (total.signum() != 0)
            LedgerRows.append(
                    context,
                    LedgerRows.row(
                            "capitalAvailability",
                            "currency",
                            currency,
                            "available",
                            available,
                            "locked",
                            locked,
                            "availablePercent",
                            available.movePointRight(2).divide(total, 2, RoundingMode.HALF_UP),
                            "lockedPercent",
                            locked.movePointRight(2).divide(total, 2, RoundingMode.HALF_UP)));
        fact(
                context,
                "capital.available",
                "capitalAvailable",
                available,
                currency,
                ReportingClock.today().toString(),
                "",
                locale);
        fact(
                context,
                "capital.locked",
                "capitalLocked",
                locked,
                currency,
                ReportingClock.today().toString(),
                "",
                locale);
    }

    private List<Transaction> periodTransactions(
            Long userId, LocalDate start, LocalDate end, Long accountId) {
        List<Transaction> all =
                transactionRepository.findByUserIdAndDateBetween(userId, start, end);
        return accountId == null
                ? all
                : all.stream().filter(t -> accountId.equals(t.getAccountId())).toList();
    }

    private void appendHistoricalNetWorth(
            StringBuilder context, Long userId, LedgerQuery query, String currency, Locale locale) {
        List<NetWorth> saved =
                netWorthService.readNetWorthSeries(userId, query.end(), query.end(), currency);
        for (NetWorth report : saved) {
            LedgerRows.append(
                    context,
                    LedgerRows.row(
                            "netWorthObservation",
                            "date",
                            report.getSnapshotDate(),
                            "reconstructed",
                            report.isReconstructed()));
            fact(
                    context,
                    "net_worth",
                    "netWorth",
                    report.getNetWorth(),
                    currency,
                    query.end().toString(),
                    "",
                    locale);
            fact(
                    context,
                    "assets.total",
                    "assets",
                    report.getTotalAssets(),
                    currency,
                    query.end().toString(),
                    "",
                    locale);
            fact(
                    context,
                    "liabilities.total",
                    "liabilities",
                    report.getTotalLiabilities(),
                    currency,
                    query.end().toString(),
                    "",
                    locale);
        }
        if (saved.isEmpty())
            context.append("No recorded positions support a net worth figure for ")
                    .append(query.end())
                    .append(". Use financial_history to see available dates.\n");
    }

    private void appendBudgetHistory(StringBuilder context, Long userId, LedgerQuery query) {
        for (Budget b : budgetRepository.findByUserId(userId)) {
            if (b.getStartDate().isAfter(query.end())
                    || b.getEndDate() != null && b.getEndDate().isBefore(query.start())) continue;
            BudgetHistoryResponse history = budgetService.getBudgetHistory(b.getId(), userId);
            if (!FinancialReportsLedger.matches(history.getCategoryName(), query.subject()))
                continue;
            for (BudgetHistoryEntry window : history.getHistory()) {
                if (window.getPeriodEnd().isBefore(query.start())
                        || window.getPeriodStart().isAfter(query.end())) continue;
                LedgerRows.append(
                        context,
                        LedgerRows.row(
                                "budgetPeriod",
                                "budgetId",
                                b.getId(),
                                "category",
                                history.getCategoryName(),
                                "currency",
                                history.getCurrency(),
                                "from",
                                window.getPeriodStart(),
                                "through",
                                window.getPeriodEnd(),
                                "allowance",
                                window.getBudgeted(),
                                "carryover",
                                window.getCarryover(),
                                "available",
                                window.getAvailable(),
                                "spent",
                                window.getSpent(),
                                "remaining",
                                window.getRemaining(),
                                "status",
                                window.getStatus(),
                                "future",
                                window.isFuture(),
                                "recurring",
                                b.getRecurring()));
            }
        }
    }

    private String accountRankLabel(
            BigDecimal value,
            BigDecimal highest,
            BigDecimal lowest,
            String currency,
            Locale locale) {
        if (highest == null) return null;
        boolean first = value.compareTo(highest) == 0;
        boolean last = value.compareTo(lowest) == 0;
        if (!first && !last) return null;
        String key =
                first && last
                        ? "ai.accounts.equal"
                        : first ? "ai.accounts.highest" : "ai.accounts.lowest";
        return messageSource.getMessage(key, new Object[] {currency}, locale);
    }

    private BigDecimal baseBalance(AccountResponse account) {
        return AccountService.comparisonBalance(account, AmountCurrencyMode.BASE);
    }

    private void appendAccountTotal(
            StringBuilder context, List<AccountResponse> accounts, String currency, Locale locale) {
        BigDecimal total = BigDecimal.ZERO;
        for (AccountResponse account : accounts) {
            BigDecimal amount = baseBalance(account);
            if (amount == null) {
                context.append("Total account balances unavailable: currency conversion failed.\n");
                return;
            }
            total = total.add(amount);
        }
        fact(
                context,
                "accounts.total",
                "accountTotal",
                total,
                currency,
                ReportingClock.today().toString(),
                "",
                locale);
    }

    private void appendNetWorth(
            StringBuilder context, Long userId, String currency, Locale locale) {
        String date = ReportingClock.today().toString();
        try {
            BigDecimal assets = netWorthService.calculateTotalAssets(userId, currency);
            BigDecimal liabilities = netWorthService.calculateTotalLiabilities(userId, currency);
            fact(
                    context,
                    "net_worth",
                    "netWorth",
                    assets.subtract(liabilities),
                    currency,
                    date,
                    "",
                    locale);
            fact(context, "assets.total", "assets", assets, currency, date, "", locale);
            fact(
                    context,
                    "liabilities.total",
                    "liabilities",
                    liabilities,
                    currency,
                    date,
                    "",
                    locale);
        } catch (RuntimeException ex) {
            context.append("Net worth unavailable; do not infer it from partial holdings.\n");
        }
    }

    private void appendCashFlow(
            StringBuilder context,
            Long userId,
            String currency,
            Locale locale,
            LocalDate start,
            LocalDate end,
            Long accountId) {
        boolean currentMonth =
                end.equals(ReportingClock.today()) && start.equals(end.withDayOfMonth(1));
        String prefix = currentMonth ? "cashflow." : "period.";
        String period = start + " / " + end;
        try {
            List<Transaction> transactions = periodTransactions(userId, start, end, accountId);
            var lines = flowLines(transactions, currency);
            BigDecimal income = CashFlowLines.total(lines, TransactionType.INCOME);
            BigDecimal expenses = CashFlowLines.total(lines, TransactionType.EXPENSE);
            fact(
                    context,
                    prefix + "income",
                    currentMonth ? "monthIncome" : "periodIncome",
                    income,
                    currency,
                    period,
                    "",
                    locale);
            fact(
                    context,
                    prefix + "expenses",
                    currentMonth ? "monthExpenses" : "periodExpenses",
                    expenses,
                    currency,
                    period,
                    "",
                    locale);
            fact(
                    context,
                    prefix + "surplus",
                    currentMonth ? "monthCashFlow" : "periodCashFlow",
                    income.subtract(expenses),
                    currency,
                    period,
                    "",
                    locale);
            context.append(
                    "Cash flow is income minus expenses. A positive cash flow is money left over after spending. Internal transfers are excluded and conversions use the transaction date.\n");
        } catch (RuntimeException ex) {
            context.append(
                    "Observed cash flow unavailable for "
                            + period
                            + "; do not infer it from recent transactions.\n");
        }
    }

    private BigDecimal inBaseCurrency(BigDecimal amount, String from, String to, LocalDate date) {
        if (to.equalsIgnoreCase(from) || amount.signum() == 0) return amount;
        return date == null
                ? exchangeRateService.convert(amount, from, to)
                : exchangeRateService.convert(amount, from, to, date);
    }

    private List<CashFlowLines.Line> flowLines(List<Transaction> transactions, String currency) {
        return CashFlowLines.of(
                transactions,
                transactionSplitRepository,
                (t, amount) -> inBaseCurrency(amount, t.getCurrency(), currency, t.getDate()));
    }

    private void appendBudgets(StringBuilder context, Long userId, Locale locale, String subject) {
        List<Budget> active =
                budgetRepository.findActiveByUserIdAndDate(userId, ReportingClock.today());
        if (active.isEmpty()) context.append("No active budgets today.\n");
        for (Budget budget : active) {
            try {
                BudgetProgressResponse progress =
                        budgetService.calculateBudgetProgress(budget.getId(), userId);
                if (!FinancialReportsLedger.matches(progress.getCategoryName(), subject)) continue;
                String period = progress.getStartDate() + " / " + progress.getEndDate();
                String prefix = "budget." + budget.getId();
                LedgerRows.append(
                        context,
                        LedgerRows.row(
                                "budget",
                                "id",
                                budget.getId(),
                                "category",
                                progress.getCategoryName(),
                                "from",
                                progress.getStartDate(),
                                "through",
                                progress.getEndDate(),
                                "frequency",
                                progress.getPeriod(),
                                "recurring",
                                progress.getRecurring(),
                                "status",
                                progress.getStatus(),
                                "percentageSpent",
                                progress.getPercentageSpent(),
                                "currency",
                                progress.getCurrency(),
                                "allowance",
                                progress.getAllowance(),
                                "carryover",
                                progress.getCarryover(),
                                "nativeCurrency",
                                progress.getNativeCurrency(),
                                "nativeBudgeted",
                                progress.getNativeBudgeted(),
                                "nativeSpent",
                                progress.getNativeSpent(),
                                "nativeRemaining",
                                progress.getNativeRemaining()));
                fact(
                        context,
                        prefix + ".limit",
                        "budgetLimit",
                        progress.getBudgeted(),
                        progress.getCurrency(),
                        period,
                        progress.getCategoryName(),
                        locale);
                fact(
                        context,
                        prefix + ".spent",
                        "budgetSpent",
                        progress.getSpent(),
                        progress.getCurrency(),
                        period,
                        progress.getCategoryName(),
                        locale);
                fact(
                        context,
                        prefix + ".remaining",
                        "budgetRemaining",
                        progress.getRemaining(),
                        progress.getCurrency(),
                        period,
                        progress.getCategoryName(),
                        locale);
            } catch (RuntimeException ex) {
                context.append("Budget ").append(budget.getId()).append(" progress unavailable.\n");
            }
        }
    }

    private void appendTransactions(
            StringBuilder context, Long userId, Locale locale, LocalDate start, LocalDate end) {
        ConversationLedger sample =
                transactionSearch.search(
                        userId,
                        locale,
                        new LedgerQuery(LedgerQuery.Section.TRANSACTIONS, start, end, null));
        context.append("Recent transaction sample, ")
                .append(sample.entries().size())
                .append(" of ")
                .append(sample.page().totalElements())
                .append(" matching postings. Use transactions for more pages.\n");
        for (FinancialFact fact : sample.facts()) appendFact(context, fact);
        for (JsonNode row : sample.entries()) LedgerRows.append(context, row);
    }

    private void appendPayeeActivity(
            StringBuilder context,
            Long userId,
            Locale locale,
            String subject,
            String currency,
            LocalDate start,
            LocalDate end,
            Long accountId) {
        Map<String, List<Transaction>> payees =
                periodTransactions(userId, start, end, accountId).stream()
                        .filter(
                                t ->
                                        t.getPayee() != null
                                                && !t.getPayee().isBlank()
                                                && FinancialReportsLedger.matches(
                                                        t.getPayee(), subject))
                        .collect(
                                Collectors.groupingBy(
                                        Transaction::getPayee,
                                        () -> new TreeMap<>(String.CASE_INSENSITIVE_ORDER),
                                        Collectors.toList()));
        Map<String, BigDecimal> expenses = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (Map.Entry<String, List<Transaction>> payee : payees.entrySet()) {
            for (TransactionType type : List.of(TransactionType.EXPENSE, TransactionType.INCOME)) {
                try {
                    BigDecimal amount =
                            CashFlowLines.total(flowLines(payee.getValue(), currency), type);
                    if (type == TransactionType.EXPENSE && amount.signum() > 0)
                        expenses.put(payee.getKey(), amount);
                    if (subject != null && amount.signum() != 0)
                        fact(
                                context,
                                "payee." + type + "." + payee.getKey(),
                                type == TransactionType.EXPENSE ? "payeeExpenses" : "payeeIncome",
                                amount,
                                currency,
                                start + " / " + end,
                                payee.getKey(),
                                locale);
                } catch (RuntimeException ex) {
                    context.append("Payee total unavailable for ")
                            .append(start)
                            .append(" / ")
                            .append(end)
                            .append(".\n");
                }
            }
        }
        expenses.entrySet().stream()
                .sorted(Map.Entry.<String, BigDecimal>comparingByValue().reversed())
                .forEach(
                        e ->
                                LedgerRows.append(
                                        context,
                                        LedgerRows.row(
                                                "merchantSpending",
                                                "merchant",
                                                e.getKey(),
                                                "expenses",
                                                e.getValue(),
                                                "currency",
                                                currency,
                                                "from",
                                                start,
                                                "through",
                                                end)));
    }

    private void appendHoldings(StringBuilder context, Long userId, Locale locale, String subject) {
        for (Asset asset : assetRepository.findCurrentHoldingsByUserId(userId)) {
            if (asset.getSoldDate() == null
                    && asset.getAcquisitionType() != AcquisitionType.PLANNED
                    && FinancialReportsLedger.matches(asset.getName(), subject)) {
                LedgerRows.append(context, FinancialReportsLedger.assetRow(asset));
                fact(
                        context,
                        "asset." + asset.getId(),
                        "assetValue",
                        asset.getTotalValue(),
                        asset.getCurrency(),
                        ReportingClock.today().toString(),
                        asset.getName(),
                        locale,
                        asset.getType());
            }
        }
        for (JsonNode property : reports.propertyRows(userId, subject, false))
            LedgerRows.append(context, property);
        for (Liability liability : liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId)) {
            if (FinancialReportsLedger.matches(liability.getName(), subject))
                appendLiability(context, liability, locale);
        }
    }

    private void appendLiability(StringBuilder context, Liability liability, Locale locale) {
        appendLiabilityFact(
                context,
                liability,
                "",
                "liabilityBalance",
                liabilityService.currentDebt(liability),
                locale);
        BigDecimal currentPayment = liabilityService.effectiveMonthlyPayment(liability);
        LedgerRows.append(context, LedgerRows.monthlyDebtPayment(liability, currentPayment));
        if (currentPayment != null) {
            appendLiabilityFact(
                    context,
                    liability,
                    ".monthlyPayment",
                    "liabilityMonthlyPayment",
                    currentPayment,
                    locale);
        }
        LocalDate next = LoanPaymentDates.nextPayment(liability, ReportingClock.today());
        RepaymentPreviewResponse breakdown =
                currentPayment != null && currentPayment.signum() > 0
                        ? liabilityService.getRepaymentPreview(
                                liability.getUserId(), liability.getId(), currentPayment, next)
                        : null;
        LedgerRows.append(
                context,
                LedgerRows.row(
                        "loanTerms",
                        "id",
                        liability.getId(),
                        "name",
                        liability.getName(),
                        "currency",
                        liability.getCurrency(),
                        "originalPrincipal",
                        liability.getPrincipal(),
                        "annualInterestPercent",
                        liability.getInterestRate(),
                        "maturity",
                        liability.getEndDate(),
                        "principalRepaymentStart",
                        liability.getAmortizationStartDate(),
                        "linkedAccountId",
                        liability.getRepresentedByAccountId(),
                        "currentPayment",
                        currentPayment,
                        "paymentPrincipal",
                        breakdown == null ? null : breakdown.getPrincipal(),
                        "paymentInterest",
                        breakdown == null ? null : breakdown.getInterest(),
                        "paymentInsurance",
                        breakdown == null ? null : breakdown.getInsurance()));
        String minimum = liability.getMinimumPayment();
        if (minimum != null && !minimum.isBlank()) {
            BigDecimal minimumPayment = new BigDecimal(minimum);
            if (minimumPayment.signum() > 0) {
                appendLiabilityFact(
                        context,
                        liability,
                        ".minimumPayment",
                        "liabilityMinimumPayment",
                        minimumPayment,
                        locale);
            }
        }
        if (liability.getAmortizationStartDate() != null) {
            context.append(
                            messageSource.getMessage(
                                    "ai.liability.amortizationStart",
                                    new Object[] {
                                        objectMapper.valueToTree(liability.getName()).toString(),
                                        liability.getAmortizationStartDate().toString()
                                    },
                                    locale))
                    .append('\n');
        }
    }

    private void appendLiabilityFact(
            StringBuilder context,
            Liability liability,
            String suffix,
            String label,
            BigDecimal amount,
            Locale locale) {
        fact(
                context,
                "liability." + liability.getId() + suffix,
                label,
                amount,
                liability.getCurrency(),
                ReportingClock.today().toString(),
                liability.getName(),
                locale,
                liability.getType());
    }

    private void fact(
            StringBuilder context,
            String id,
            String labelKey,
            BigDecimal amount,
            String currency,
            String period,
            String entity,
            Locale locale) {
        fact(context, id, labelKey, amount, currency, period, entity, locale, null);
    }

    private void fact(
            StringBuilder context,
            String id,
            String labelKey,
            BigDecimal amount,
            String currency,
            String period,
            String entity,
            Locale locale,
            Enum<?> type) {
        FinancialFact fact =
                new FinancialFact(
                        id,
                        messageSource.getMessage("ai.fact." + labelKey, null, locale),
                        FinancialFact.decimalAmount(amount, currency),
                        defaultCurrencyProvider.resolve(currency),
                        period,
                        entity == null ? "" : entity,
                        type == null ? null : type.name());
        appendFact(context, fact);
    }

    private void appendFact(StringBuilder context, FinancialFact fact) {
        try {
            context.append("[FACT] ").append(objectMapper.writeValueAsString(fact)).append('\n');
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Could not encode a financial fact", ex);
        }
    }
}
