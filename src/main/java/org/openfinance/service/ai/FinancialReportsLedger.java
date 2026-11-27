package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.AssetAllocation;
import org.openfinance.dto.BalanceHistoryPoint;
import org.openfinance.dto.PortfolioPerformance;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.entity.Account;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.NetWorth;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.service.AccountCurrencyService;
import org.openfinance.service.AccountService;
import org.openfinance.service.DashboardService;
import org.openfinance.service.DefaultCurrencyProvider;
import org.openfinance.service.LiabilityService;
import org.openfinance.service.NetWorthService;
import org.openfinance.service.RealEstateService;
import org.openfinance.util.ReportingClock;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
class FinancialReportsLedger {
    private final AccountService accounts;
    private final AccountCurrencyService accountCurrencies;
    private final AccountRepository accountRepository;
    private final AssetRepository assets;
    private final NetWorthService netWorth;
    private final DashboardService dashboard;
    private final RealEstateService properties;
    private final DefaultCurrencyProvider currencies;
    private final LiabilityRepository liabilities;
    private final LiabilityService liabilityService;

    ConversationLedger history(Long userId, LedgerQuery query) {
        LocalDate today = ReportingClock.today();
        LocalDate start = query.start() == null ? today.withDayOfMonth(1) : query.start();
        LocalDate end = query.end() == null || query.end().isAfter(today) ? today : query.end();
        List<JsonNode> rows = new ArrayList<>();
        if (start.isAfter(end))
            return LedgerRows.records("The requested period has no recorded dates yet.", rows);
        if (query.accountId() != null || query.subject() != null)
            return accountHistory(userId, query, start, end);
        String currency = currencies.resolveForUser(userId);
        boolean closing = false;
        for (NetWorth point : netWorth.readNetWorthSeries(userId, start, end, currency)) {
            rows.add(
                    LedgerRows.row(
                            "netWorth",
                            "date",
                            point.getSnapshotDate(),
                            "netWorth",
                            point.getNetWorth(),
                            "assets",
                            point.getTotalAssets(),
                            "liabilities",
                            point.getTotalLiabilities(),
                            "currency",
                            currency,
                            "reconstructed",
                            point.isReconstructed()));
            closing |= end.equals(point.getSnapshotDate());
        }
        for (LocalDate from = start; !from.isAfter(end); ) {
            LocalDate to = from.withDayOfMonth(from.lengthOfMonth());
            if (to.isAfter(end)) to = end;
            Map<String, BigDecimal> flow = dashboard.getCashFlow(userId, from, to);
            rows.add(
                    LedgerRows.row(
                            "cashFlow",
                            "from",
                            from,
                            "through",
                            to,
                            "income",
                            flow.get("income"),
                            "expenses",
                            flow.get("expenses"),
                            "net",
                            flow.get("netCashFlow"),
                            "currency",
                            currency));
            from = to.plusDays(1);
        }
        return LedgerRows.records(
                "Financial history for "
                        + start
                        + " through "
                        + end
                        + ". Net worth uses saved observations, reconstruction from recorded positions and prices, and the live balance for today."
                        + (closing
                                ? ""
                                : " No recorded positions support a net worth figure for "
                                        + end
                                        + "."),
                rows);
    }

    private ConversationLedger accountHistory(
            Long userId, LedgerQuery query, LocalDate start, LocalDate end) {
        List<JsonNode> rows = new ArrayList<>();
        List<Account> selected =
                query.accountId() == null
                        ? accountRepository.findByUserId(userId)
                        : accountRepository.findByIdAndUserId(query.accountId(), userId).stream()
                                .toList();
        for (Account account : selected) {
            if (!matches(account.getName(), query.subject())) continue;
            for (BalanceHistoryPoint point :
                    accounts.getAccountBalanceHistory(account.getId(), userId, start, end)) {
                AccountCurrencyService.Position position =
                        accountCurrencies.historicalPosition(
                                account, point.balance(), point.date(), userId);
                rows.add(
                        LedgerRows.row(
                                "closingCashBalance",
                                "accountId",
                                account.getId(),
                                "account",
                                account.getName(),
                                "date",
                                point.date(),
                                "balance",
                                position.amount(),
                                "currency",
                                position.currency()));
            }
        }
        return LedgerRows.records(
                "Account closing cash balances for "
                        + start
                        + " through "
                        + end
                        + ". Linked asset valuations are reported separately.",
                rows);
    }

    ConversationLedger portfolio(Long userId, LedgerQuery query) {
        LocalDate today = ReportingClock.today();
        LocalDate start = query.start() == null ? today.withDayOfMonth(1) : query.start();
        LocalDate end = query.end() == null || query.end().isAfter(today) ? today : query.end();
        List<JsonNode> rows = propertyRows(userId, query.subject(), true);
        for (Asset a : assets.findCurrentHoldingsByUserId(userId)) {
            if (a.getType() != AssetType.REAL_ESTATE && matches(a.getName(), query.subject()))
                rows.add(assetRow(a));
        }
        if (query.subject() == null) {
            for (AssetAllocation a : dashboard.getAssetAllocation(userId))
                rows.add(
                        LedgerRows.row(
                                "currentAllocation",
                                "assetType",
                                a.getType(),
                                "amount",
                                a.getTotalValue(),
                                "percentage",
                                a.getPercentage(),
                                "count",
                                a.getAssetCount(),
                                "currency",
                                a.getCurrency()));
            if (!start.isAfter(end))
                for (PortfolioPerformance metric :
                        dashboard.getPortfolioPerformance(userId, start, end)) {
                    rows.add(
                            LedgerRows.row(
                                    "portfolioMetric",
                                    "label",
                                    metric.getLabel(),
                                    "currentValue",
                                    metric.getCurrentValue(),
                                    "change",
                                    metric.getChangeAmount(),
                                    "changePercentage",
                                    metric.getChangePercentage(),
                                    "currency",
                                    metric.getCurrency()));
                }
        }
        return LedgerRows.records(
                "Positions and unrealized gains as of "
                        + today
                        + ". Requested performance period: "
                        + start
                        + " through "
                        + end
                        + ". OF does not currently calculate a historical portfolio return.",
                rows);
    }

    List<JsonNode> propertyRows(Long userId, String subject, boolean includeMortgagePayments) {
        List<JsonNode> rows = new ArrayList<>();
        Set<Long> mortgages = new HashSet<>();
        for (RealEstatePropertyResponse property :
                properties.getPropertiesByUserId(userId, null, false)) {
            if (property.getAcquisitionType() == AcquisitionType.PLANNED
                    || !matches(property.getName(), subject)) continue;
            Long mortgageId = property.getMortgageId();
            if (includeMortgagePayments && mortgageId != null && mortgages.add(mortgageId))
                liabilities
                        .findByIdAndUserId(mortgageId, userId)
                        .map(
                                loan ->
                                        LedgerRows.monthlyDebtPayment(
                                                loan,
                                                liabilityService.effectiveMonthlyPayment(loan)))
                        .ifPresent(rows::add);
            rows.add(
                    LedgerRows.row(
                            "property",
                            "id",
                            property.getId(),
                            "assetId",
                            property.getAssetId(),
                            "name",
                            property.getName(),
                            "type",
                            property.getPropertyType(),
                            "asOf",
                            ReportingClock.today(),
                            "currency",
                            property.getCurrency(),
                            "value",
                            property.getCurrentValue(),
                            "purchasePrice",
                            property.getPurchasePrice(),
                            "mortgageId",
                            property.getMortgageId(),
                            "mortgage",
                            property.getMortgageName(),
                            "mortgageBalance",
                            property.getMortgageBalance(),
                            "mortgageOriginalBalance",
                            property.getMortgageOriginalBalance(),
                            "mortgageCurrency",
                            property.getMortgageCurrency(),
                            "allocatedDebt",
                            property.getAllocatedDebt(),
                            "equity",
                            property.getEquity(),
                            "equityPercentage",
                            property.getEquityPercentage(),
                            "monthlyRentalIncome",
                            property.getRentalIncome(),
                            "rentalYieldPercentage",
                            property.getRentalYield(),
                            "roiPercentage",
                            property.getRoi()));
        }
        return rows;
    }

    static JsonNode assetRow(Asset asset) {
        BigDecimal basis = asset.getPurchasePrice() == null ? null : asset.getPerformanceBasis();
        return LedgerRows.row(
                "holding",
                "id",
                asset.getId(),
                "name",
                asset.getName(),
                "type",
                asset.getType(),
                "accountId",
                asset.getAccountId(),
                "symbol",
                asset.getSymbol(),
                "quantity",
                asset.getQuantity(),
                "unitPrice",
                asset.getCurrentPrice(),
                "purchaseUnitPrice",
                asset.getPurchasePrice(),
                "totalCost",
                asset.getPurchasePrice() == null ? null : asset.getTotalCost(),
                "performanceBasis",
                basis,
                "unrealizedGain",
                basis == null ? null : asset.getUnrealizedGain(),
                "value",
                asset.getTotalValue(),
                "currency",
                asset.getCurrency(),
                "asOf",
                ReportingClock.today());
    }

    static boolean matches(String name, String subject) {
        return subject == null
                || (name != null
                        && name.toLowerCase(Locale.ROOT)
                                .contains(subject.toLowerCase(Locale.ROOT)));
    }
}
