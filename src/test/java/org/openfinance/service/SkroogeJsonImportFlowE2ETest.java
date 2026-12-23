package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.SecretKey;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openfinance.config.TestDatabaseConfig;
import org.openfinance.dto.CashFlowGranularity;
import org.openfinance.dto.CashFlowPeriod;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.dto.LoginRequest;
import org.openfinance.dto.LoginResponse;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.dto.UserRegistrationRequest;
import org.openfinance.entity.Account;
import org.openfinance.entity.Asset;
import org.openfinance.entity.ImportSession;
import org.openfinance.entity.ImportSession.ImportStatus;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.User;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionKeyCache;
import org.openfinance.util.DatabaseCleanupService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

/**
 * Deterministic end-to-end test for the Skrooge JSON import flow. Drives the real {@link
 * ImportService} pipeline (store file → async parse → {@code confirmImport} → account creation →
 * transaction persistence → balance recalculation) against a small synthetic export and asserts the
 * persisted account balances, native currencies, and transaction count.
 *
 * <p>Unlike the parser-level regression test, this exercises the {@code ImportService} + {@code
 * AccountService} path that produces the balance a user actually sees, including native currency
 * handling (EUR vs XOF), the foreign-currency peg conversion, investment valuation, and transfer
 * persistence. {@link ExchangeRateService} is mocked so the flow is hermetic and offline
 * (production performs a live Yahoo Finance fetch when creating foreign-currency accounts).
 */
@SpringBootTest
@Import(TestDatabaseConfig.class)
@ActiveProfiles("test")
@TestPropertySource(properties = "application.import.skrooge-json-enabled=true")
@DisplayName("Skrooge JSON import flow — deterministic end-to-end")
class SkroogeJsonImportFlowE2ETest {

    private static final BigDecimal TOLERANCE = new BigDecimal("0.01");

    @MockBean private ExchangeRateService exchangeRateService;
    @MockBean private org.openfinance.provider.MarketDataProvider marketData;
    // Scheduled refreshes must not race fixture cleanup and registration at the top of the hour.
    @MockBean private org.openfinance.scheduler.MarketDataScheduler marketDataScheduler;
    @MockBean private OperationHistoryService operationHistoryService;

    @Autowired private UserService userService;
    @Autowired private AuthService authService;
    @Autowired private EncryptionKeyCache encryptionKeyCache;
    @Autowired private FileStorageService fileStorageService;
    @Autowired private ImportService importService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private org.openfinance.repository.TransactionSplitRepository splitRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private DatabaseCleanupService databaseCleanupService;
    @Autowired private TransactionRuleService rules;
    @Autowired private TransactionService transactions;
    @Autowired private org.openfinance.repository.AssetRepository assets;
    @Autowired private AccountService accountsService;
    @Autowired private NetWorthService netWorth;
    @Autowired private DashboardService dashboard;
    @Autowired private AssetService assetService;
    @Autowired private org.openfinance.repository.InterestRateVariationRepository interestRates;
    @Autowired private org.openfinance.repository.CurrencyRepository currencies;
    @Autowired private org.openfinance.repository.AssetPriceHistoryRepository priceHistory;
    @Autowired private AssetPriceHistoryWriter priceWriter;
    @Autowired private org.openfinance.repository.NetWorthRepository snapshots;

    @Test
    void reconstructsDatedMarketValueWithoutChangingOpeningDatesOrUsingLaterSalesAndPrices()
            throws Exception {
        ImportSession session =
                importData(
                        "dated-holdings.json",
                        datedHoldingsJson().getBytes(StandardCharsets.UTF_8));
        assertThat(session.getStatus()).isEqualTo(ImportStatus.COMPLETED);
        assertThat(session.getErrorCount()).isZero();
        Asset doge = assets.findByUserId(userId).getFirst();
        assertThat(doge.getQuantity()).isEqualByComparingTo("48.3529383");
        assertThat(doge.getPurchaseDate()).isEqualTo(LocalDate.of(2024, 11, 13));
        assertThat(priceHistory.findByAssetIdAndUserIdOrderByPriceDateAsc(doge.getId(), userId))
                .hasSize(4);
        Account undated =
                accountRepository.findByUserId(userId).stream()
                        .filter(account -> account.getName().equals("Undated loan"))
                        .findFirst()
                        .orElseThrow();
        assertThat(undated.getOpeningDate()).isEqualTo(LocalDate.now());
        assertThat(undated.getOpeningBalance()).isEqualByComparingTo("744.95");

        LocalDate yearEnd = LocalDate.of(2024, 12, 31);
        netWorth.backfillNetWorthHistory(userId, yearEnd, yearEnd, "EUR", true);
        assertThat(
                        snapshots
                                .findByUserIdAndSnapshotDate(userId, yearEnd)
                                .orElseThrow()
                                .getNetWorth())
                .isEqualByComparingTo("62.522240163947");

        assetService.updateAsset(
                doge.getId(),
                userId,
                org.openfinance.dto.AssetRequest.builder()
                        .currentPrice(new BigDecimal("999"))
                        .build());
        assertThat(snapshots.findByUserIdAndSnapshotDate(userId, yearEnd)).isPresent();
        netWorth.backfillNetWorthHistory(userId, yearEnd, yearEnd, "EUR", true);
        assertThat(
                        snapshots
                                .findByUserIdAndSnapshotDate(userId, yearEnd)
                                .orElseThrow()
                                .getNetWorth())
                .isEqualByComparingTo("62.522240163947");
        assertThat(accountRepository.findById(undated.getId()).orElseThrow().getOpeningDate())
                .isEqualTo(LocalDate.now());
    }

    @Test
    void historicalQuoteCorrectionsRebuildDerivedSnapshotsAndPreserveObservedSnapshots()
            throws Exception {
        importData("dated-holdings.json", datedHoldingsJson().getBytes(StandardCharsets.UTF_8));
        Asset doge = assets.findByUserId(userId).getFirst();
        LocalDate yearEnd = LocalDate.of(2024, 12, 31);
        netWorth.backfillNetWorthHistory(userId, yearEnd, yearEnd, "EUR", true);
        org.openfinance.entity.NetWorth observed =
                org.openfinance.entity.NetWorth.builder()
                        .userId(userId)
                        .snapshotDate(yearEnd.minusDays(1))
                        .totalAssets(new BigDecimal("80"))
                        .totalLiabilities(BigDecimal.ZERO)
                        .netWorth(new BigDecimal("80"))
                        .currency("EUR")
                        .build();
        snapshots.saveAndFlush(observed);
        priceWriter.record(
                userId, doge, yearEnd.minusDays(4), new BigDecimal("0.30"), "EUR", "MANUAL");
        assertThat(snapshots.findByUserIdAndSnapshotDate(userId, yearEnd)).isEmpty();
        assertThat(snapshots.findByUserIdAndSnapshotDate(userId, yearEnd.minusDays(1))).isPresent();
        netWorth.backfillNetWorthHistory(userId, yearEnd, yearEnd, "EUR");
        assertThat(
                        snapshots
                                .findByUserIdAndSnapshotDate(userId, yearEnd)
                                .orElseThrow()
                                .getNetWorth())
                .isEqualByComparingTo("62.913");
    }

    private String datedHoldingsJson() {
        return """
                {"account":[{"id":1,"t_name":"Doge","t_type":"A","t_close":true},
                            {"id":2,"t_name":"Undated loan","t_type":"C","t_close":false}],
                 "unit":[{"id":1,"t_name":"Euro (EUR)","t_symbol":"EUR","t_type":"1"},
                         {"id":2,"t_name":"Dogecoin","t_symbol":"DOGE","t_type":"S","rd_unit_id":1}],
                 "payee":[{"id":1,"t_name":"Broker"}],
                 "operation":[{"id":1,"rd_account_id":1,"rc_unit_id":2,"d_date":"0000-00-00"},
                              {"id":2,"rd_account_id":1,"rc_unit_id":2,"d_date":"2024-11-13","r_payee_id":1,"t_mode":"Buy"},
                              {"id":3,"rd_account_id":1,"rc_unit_id":2,"d_date":"2025-01-01","r_payee_id":1,"t_mode":"Sell"},
                              {"id":4,"rd_account_id":2,"rc_unit_id":1,"d_date":"0000-00-00"}],
                 "suboperation":[{"id":1,"rd_operation_id":1,"f_value":"0"},
                                 {"id":2,"rd_operation_id":2,"f_value":"209.71"},
                                 {"id":3,"rd_operation_id":3,"f_value":"-161.3570617"},
                                 {"id":4,"rd_operation_id":4,"f_value":"744.95"}],
                 "unitvalue":[{"id":1,"rd_unit_id":2,"d_date":"2024-11-13","f_quantity":"0.3561283785"},
                              {"id":2,"rd_unit_id":2,"d_date":"2024-12-27","f_quantity":"0.2981366657"},
                              {"id":3,"rd_unit_id":2,"d_date":"2025-01-01","f_quantity":"0.20"},
                              {"id":4,"rd_unit_id":2,"d_date":"2026-01-01","f_quantity":"0.06443275927"}]}
                """;
    }

    @Test
    void loadsQuotesBeforeRebuildingPreviouslyCachedDatesWithZeroHoldings() throws Exception {
        importData("dated-holdings.json", datedHoldingsJson().getBytes(StandardCharsets.UTF_8));
        Asset doge = assets.findByUserId(userId).getFirst();
        doge.setPurchaseDate(LocalDate.of(2022, 1, 1));
        assets.saveAndFlush(doge);
        priceHistory.deleteAllInBatch();
        LocalDate start = LocalDate.of(2023, 12, 31);
        LocalDate end = LocalDate.of(2024, 12, 31);
        snapshots.saveAndFlush(
                org.openfinance.entity.NetWorth.builder()
                        .userId(userId)
                        .snapshotDate(start)
                        .totalAssets(BigDecimal.TEN)
                        .totalLiabilities(BigDecimal.ZERO)
                        .netWorth(BigDecimal.TEN)
                        .currency("EUR")
                        .reconstructed(true)
                        .build());
        org.mockito.Mockito.when(marketData.getHistoricalPrices(anyString(), any(), any()))
                .thenReturn(
                        List.of(
                                org.openfinance.dto.HistoricalPrice.builder()
                                        .date(start.minusDays(1))
                                        .close(new BigDecimal("0.1"))
                                        .currency("EUR")
                                        .build(),
                                org.openfinance.dto.HistoricalPrice.builder()
                                        .date(end.minusDays(4))
                                        .close(new BigDecimal("0.2981366657"))
                                        .currency("EUR")
                                        .build()));

        netWorth.backfillNetWorthHistory(userId, start, end, "EUR");

        assertThat(snapshots.findByUserIdAndSnapshotDate(userId, start).orElseThrow().getNetWorth())
                .isZero();
        assertThat(snapshots.findByUserIdAndSnapshotDate(userId, end).orElseThrow().getNetWorth())
                .isEqualByComparingTo("62.522240163947");
    }

    @Test
    void officialPegValuationPreservesNewlyImportedAmountsAndIncludesClosedPositions()
            throws Exception {
        useOfficialFx();
        com.fasterxml.jackson.databind.ObjectMapper json =
                new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.JsonNode source = json.readTree(syntheticSkroogeJson());
        for (com.fasterxml.jackson.databind.JsonNode account : source.path("account")) {
            ((com.fasterxml.jackson.databind.node.ObjectNode) account).put("t_close", true);
        }
        ImportSession imported = importData("closed-parity.json", json.writeValueAsBytes(source));
        assertThat(imported.getErrorCount()).isZero();
        assertThat(accountRepository.findByUserId(userId))
                .allSatisfy(
                        account -> {
                            assertThat(account.getIsActive()).isFalse();
                            assertThat(account.getDeletedDate()).isNull();
                        });
        Account cfa =
                accountRepository.findByUserId(userId).stream()
                        .filter(account -> "XOF".equals(account.getCurrency()))
                        .findFirst()
                        .orElseThrow();
        assertThat(cfa.getBalance()).isEqualByComparingTo("10000");
        assertThat(transactionRepository.findActiveByAccountId(cfa.getId()))
                .singleElement()
                .satisfies(tx -> assertThat(tx.getAmount()).isEqualByComparingTo("10000"));
        BigDecimal expected =
                new BigDecimal("1450")
                        .add(
                                new BigDecimal("10000")
                                        .divide(
                                                new BigDecimal("655.957"),
                                                18,
                                                RoundingMode.HALF_UP));
        assertThat(netWorth.calculateNetWorth(userId, java.time.LocalDate.now(), "EUR"))
                .isEqualByComparingTo(expected);
    }

    @Test
    void reconcilesLatestFourFixtureUsingOfficialParity() throws Exception {
        java.nio.file.Path fixture = java.nio.file.Path.of("samples/latest_4.json");
        org.junit.jupiter.api.Assumptions.assumeTrue(java.nio.file.Files.exists(fixture));
        useOfficialFx();
        // The zero USD opening now correctly creates a USD account. Value it with this
        // fixture's latest stored quote (2026-11-07), without calling an external FX provider.
        BigDecimal usdToEur = new BigDecimal("0.8956560681");
        org.mockito.Mockito.doReturn(usdToEur)
                .when(exchangeRateService)
                .getExchangeRate(eq("USD"), eq("EUR"), any());
        org.mockito.Mockito.doAnswer(call -> call.<BigDecimal>getArgument(0).multiply(usdToEur))
                .when(exchangeRateService)
                .convert(any(), eq("USD"), eq("EUR"));
        org.mockito.Mockito.doAnswer(call -> call.<BigDecimal>getArgument(0).multiply(usdToEur))
                .when(exchangeRateService)
                .convert(any(), eq("USD"), eq("EUR"), any());
        ImportSession imported =
                importData("latest_4.json", java.nio.file.Files.readAllBytes(fixture));
        assertThat(imported.getErrorCount()).isZero();
        assertThat(accountRepository.findByUserId(userId)).hasSize(34);
        assertThat(accountRepository.findByUserId(userId))
                .filteredOn(account -> "USD".equals(account.getCurrency()))
                .singleElement()
                .satisfies(account -> assertThat(account.getOpeningBalance()).isZero());
        assertThat(
                        netWorth.calculateNetWorth(userId, java.time.LocalDate.now(), "EUR")
                                .setScale(2, RoundingMode.HALF_UP))
                .isEqualByComparingTo("120234.66");

        List<CashFlowPeriod> history =
                dashboard.getCashFlowHistory(userId, CashFlowGranularity.MONTH, 2026, 9);
        assertCashFlow(history.get(8), "4040.11", "3492.80", "547.32");
        assertCashFlow(history.get(9), "244.00", "1926.18", "-1682.18");
    }

    @Test
    @DisplayName("Linked cash and holding movements stay transfers through import, edit and delete")
    void classifiesHoldingFundingWithoutChangingCashOrUnits() throws Exception {
        byte[] source = holdingFundingJson().getBytes(StandardCharsets.UTF_8);
        assertThat(importData("funding.json", source).getErrorCount()).isZero();
        Transaction cash = importedTransaction(4);
        Transaction holding = importedTransaction(5);
        assertThat(cash.getTransferId()).isNotBlank().isEqualTo(holding.getTransferId());
        assertThat(cash.getToAccountId()).isEqualTo(holding.getAccountId());
        assertThat(holding.getToAccountId()).isEqualTo(cash.getAccountId());
        assertThat(cash.getAmount()).isEqualByComparingTo("2550");
        assertThat(holding.getAmount()).isEqualByComparingTo("2549.99925");
        assertThat(holding.getInvestmentQuantity()).isEqualByComparingTo("0.01133333");
        assertThat(holding.getBalanceAmount()).isZero();
        assertThat(holding.isCashMovement()).isFalse();
        assertThat(cash.getCategoryId()).isNull();
        assertThat(holding.getCategoryId()).isNull();
        assertFundingBalances(cash, holding, "10950", "0.01133333");
        assertFundingCashFlow();

        transactions.updateTransfer(
                cash.getTransferId(),
                userId,
                TransferUpdateRequest.builder()
                        .fromAccountId(cash.getAccountId())
                        .toAccountId(holding.getAccountId())
                        .amount(cash.getAmount())
                        .currency(cash.getCurrency())
                        .date(cash.getDate())
                        .description("Renamed funding")
                        .build());
        assertThat(importData("funding-again.json", source).getErrorCount()).isZero();
        assertThat(transactionRepository.countByUserId(userId)).isEqualTo(4);
        assertThat(transactionRepository.findById(holding.getId()).orElseThrow().getAmount())
                .isEqualByComparingTo("2549.99925");
        assertFundingBalances(cash, holding, "10950", "0.01133333");
        assertFundingCashFlow();

        transactions.deleteTransaction(holding.getId(), userId);
        assertThat(transactionRepository.findAllById(List.of(cash.getId(), holding.getId())))
                .hasSize(2)
                .allMatch(Transaction::getIsDeleted);
        assertFundingBalances(cash, holding, "13500", "0");
        assertFundingCashFlow();
    }

    @Test
    void mixedPaymentsKeepStatementTotalsAndLinkOnlyTheTransferredPortion() throws Exception {
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var source =
                (com.fasterxml.jackson.databind.node.ObjectNode)
                        json.readTree(syntheticSkroogeJson());
        var operations = source.withArray("operation");
        operations.remove(5);
        operations.remove(4);
        // Here the incoming transfer is smaller than the expense on the receiving statement.
        operations
                .addObject()
                .put("id", 5)
                .put("rd_account_id", 20)
                .put("d_date", "2024-01-15")
                .put("i_group_id", 100)
                .put("rc_unit_id", 1);
        operations
                .addObject()
                .put("id", 6)
                .put("rd_account_id", 10)
                .put("d_date", "2024-01-15")
                .put("i_group_id", 100)
                .put("rc_unit_id", 1);
        source.set(
                "suboperation",
                json.readTree(
                        """
              [
                {"id":11,"rd_operation_id":1,"r_category_id":0,"f_value":"1000.00"},
                {"id":21,"rd_operation_id":2,"r_category_id":100,"f_value":"-100.00"},
                {"id":22,"rd_operation_id":2,"r_category_id":101,"f_value":"15.00"},
                {"id":31,"rd_operation_id":3,"r_category_id":100,"f_value":"-20.00","t_comment":"Fee"},
                {"id":32,"rd_operation_id":3,"r_category_id":0,"f_value":"-200.00","r_refund_id":7},
                {"id":41,"rd_operation_id":4,"r_category_id":200,"f_value":"200.00"},
                {"id":51,"rd_operation_id":5,"r_category_id":200,"f_value":"40.00"},
                {"id":52,"rd_operation_id":5,"r_category_id":100,"f_value":"-50.00"},
                {"id":61,"rd_operation_id":6,"r_category_id":200,"f_value":"-40.00"}
              ]
              """));
        var result = importData("mixed.json", json.writeValueAsBytes(source));
        assertThat(result.getErrorCount()).isZero();
        assertThat(transactionRepository.countByUserId(userId)).isEqualTo(5);
        var payment = transactions.getTransactionById(importedTransaction(3).getId(), userId);
        var credit = transactions.getTransactionById(importedTransaction(4).getId(), userId);
        assertThat(payment.getAmount()).isEqualByComparingTo("220");
        assertThat(payment.getTransferId()).isNull();
        assertThat(payment.getSplits()).hasSize(2);
        var fee = payment.getSplits().getFirst();
        assertThat(fee.getAmount()).isEqualByComparingTo("20");
        assertThat(fee.getDescription()).isEqualTo("Fee");
        assertThat(fee.getCategoryId()).isNotNull();
        var deposit = payment.getSplits().getLast();
        assertThat(deposit.getCategoryId()).isNull();
        assertThat(deposit.getTags()).contains("Holiday");
        assertThat(deposit.getAmount()).isEqualByComparingTo("200");
        assertThat(deposit.getToAccountId()).isEqualTo(credit.getAccountId());
        assertThat(deposit.getTransferTransactionId()).isEqualTo(credit.getId());
        assertThat(credit.getSplitParentId()).isEqualTo(payment.getId());
        var other = transactions.getTransactionById(importedTransaction(5).getId(), userId);
        assertThat(other.getAmount()).isEqualByComparingTo("10");
        assertThat(other.getSplits().getFirst().getDirection())
                .isEqualTo(org.openfinance.entity.TransactionType.INCOME);
        assertThat(other.getSplits().getFirst().getTransferTransactionId())
                .isEqualTo(importedTransaction(6).getId());
        assertThat(accountRepository.findById(payment.getAccountId()).orElseThrow().getBalance())
                .isEqualByComparingTo("655");
        assertThat(accountRepository.findById(credit.getAccountId()).orElseThrow().getBalance())
                .isEqualByComparingTo("190");
        var totals =
                dashboard.getCashFlow(userId, LocalDate.of(2024, 1, 1), LocalDate.of(2024, 1, 31));
        assertThat(totals.get("income")).isEqualByComparingTo("15");
        assertThat(totals.get("expenses")).isEqualByComparingTo("170");
        assertThat(totals.get("netCashFlow")).isEqualByComparingTo("-155");
    }

    private Transaction importedTransaction(long sourceId) {
        return transactionRepository.findByUserId(userId).stream()
                .filter(tx -> ("skrooge:operation:" + sourceId).equals(tx.getExternalReference()))
                .findFirst()
                .orElseThrow();
    }

    private void assertFundingBalances(
            Transaction cash, Transaction holding, String cashBalance, String quantity) {
        assertThat(accountRepository.findById(cash.getAccountId()).orElseThrow().getBalance())
                .isEqualByComparingTo(cashBalance);
        assertThat(accountRepository.findById(holding.getAccountId()).orElseThrow().getBalance())
                .isZero();
        Asset asset = assets.findById(holding.getAssetId()).orElseThrow();
        assertThat(asset.getQuantity()).isEqualByComparingTo(quantity);
    }

    private void assertFundingCashFlow() {
        Map<String, BigDecimal> totals =
                dashboard.getCashFlow(userId, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30));
        assertThat(totals.get("income")).isEqualByComparingTo("4000");
        assertThat(totals.get("expenses")).isEqualByComparingTo("500");
        assertThat(totals.get("netCashFlow")).isEqualByComparingTo("3500");
        CashFlowPeriod september =
                dashboard.getCashFlowHistory(userId, CashFlowGranularity.MONTH, 2026, 9).get(8);
        assertCashFlow(september, "4000", "500", "3500");
    }

    private void assertCashFlow(CashFlowPeriod period, String income, String expense, String net) {
        assertThat(period.getIncome().setScale(2, RoundingMode.HALF_UP))
                .isEqualByComparingTo(income);
        assertThat(period.getExpense().setScale(2, RoundingMode.HALF_UP))
                .isEqualByComparingTo(expense);
        assertThat(
                        period.getIncome()
                                .subtract(period.getExpense())
                                .setScale(2, RoundingMode.HALF_UP))
                .isEqualByComparingTo(net);
    }

    private String holdingFundingJson() {
        return """
                {
                  "account": [
                    {"id":10,"t_name":"Funding cash","t_type":"C","t_close":false},
                    {"id":20,"t_name":"Property holding","t_type":"A","t_close":false}
                  ],
                  "unit": [
                    {"id":1,"t_name":"Euro (EUR)","t_symbol":"EUR","t_type":"1"},
                    {"id":2,"t_name":"Property","t_symbol":"PROPERTY","t_type":"S","rd_unit_id":1}
                  ],
                  "operation": [
                    {"id":1,"rd_account_id":10,"d_date":"0000-00-00","rc_unit_id":1},
                    {"id":2,"rd_account_id":10,"d_date":"2026-09-01","rc_unit_id":1,"t_comment":"Salary"},
                    {"id":3,"rd_account_id":10,"d_date":"2026-09-02","rc_unit_id":1,"t_comment":"Rent"},
                    {"id":4,"rd_account_id":10,"d_date":"2026-09-28","rc_unit_id":1,"i_group_id":42,"t_comment":"Funding"},
                    {"id":5,"rd_account_id":20,"d_date":"2026-09-28","rc_unit_id":2,"i_group_id":42,"t_comment":"Funding"}
                  ],
                  "suboperation": [
                    {"id":1,"rd_operation_id":1,"f_value":"10000"},
                    {"id":2,"rd_operation_id":2,"f_value":"4000"},
                    {"id":3,"rd_operation_id":3,"f_value":"-500"},
                    {"id":4,"rd_operation_id":4,"f_value":"-2550"},
                    {"id":5,"rd_operation_id":5,"f_value":"0.01133333"}
                  ],
                  "unitvalue": [{"id":1,"rd_unit_id":2,"d_date":"2026-01-01","f_quantity":"225000"}]
                }
                """;
    }

    private void useOfficialFx() {
        currencies
                .findByCode("EUR")
                .orElseGet(
                        () ->
                                currencies.save(
                                        org.openfinance.entity.Currency.builder()
                                                .code("EUR")
                                                .name("Euro")
                                                .symbol("€")
                                                .build()));
        currencies
                .findByCode("XOF")
                .orElseGet(
                        () ->
                                currencies.save(
                                        org.openfinance.entity.Currency.builder()
                                                .code("XOF")
                                                .name("West African CFA franc")
                                                .symbol("CFA")
                                                .build()));
        ExchangeRateService official =
                new ExchangeRateService(
                        org.mockito.Mockito.mock(
                                org.openfinance.repository.ExchangeRateRepository.class),
                        currencies,
                        org.mockito.Mockito.mock(org.openfinance.provider.MarketDataProvider.class),
                        org.mockito.Mockito.mock(CurrencyTypeResolver.class),
                        Runnable::run);
        lenient()
                .when(exchangeRateService.getExchangeRate(anyString(), anyString(), any()))
                .thenAnswer(
                        call ->
                                official.getExchangeRate(
                                        call.getArgument(0),
                                        call.getArgument(1),
                                        call.getArgument(2)));
        lenient()
                .when(exchangeRateService.convert(any(), anyString(), anyString()))
                .thenAnswer(
                        call ->
                                official.convert(
                                        call.getArgument(0),
                                        call.getArgument(1),
                                        call.getArgument(2)));
        lenient()
                .when(exchangeRateService.convert(any(), anyString(), anyString(), any()))
                .thenAnswer(
                        call ->
                                official.convert(
                                        call.getArgument(0),
                                        call.getArgument(1),
                                        call.getArgument(2),
                                        call.getArgument(3)));
    }

    @Test
    void importsInterestSettingsIdempotentlyAndReportsUnsupportedAndConflictingRows()
            throws Exception {
        com.fasterxml.jackson.databind.ObjectMapper json =
                new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode source =
                (com.fasterxml.jackson.databind.node.ObjectNode)
                        json.readTree(syntheticSkroogeJson());
        source.set(
                "interest",
                json.readTree(
                        """
                [
                  {"id":1,"rd_account_id":20,"d_date":"2024-01-01","f_rate":"1.123456789012345678","t_income_value_date_mode":"F","t_expenditure_value_date_mode":"2","t_base":"365"},
                  {"id":2,"rd_account_id":20,"d_date":"2025-01-01","f_rate":0,"t_income_value_date_mode":"0","t_expenditure_value_date_mode":"0","t_base":"24"},
                  {"id":3,"rd_account_id":20,"d_date":"2025-06-01","f_rate":3,"t_income_value_date_mode":"?","t_expenditure_value_date_mode":"0","t_base":"365"}
                ]
                """));
        String upload =
                fileStorageService.storeFile(
                        new MockMultipartFile(
                                "file",
                                "interest.json",
                                "application/json",
                                json.writeValueAsBytes(source)),
                        userId);
        Long savingsId = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            if (attempt == 2) {
                org.openfinance.entity.InterestRateVariation existing =
                        interestRates.findByAccountIdOrderByValidFromDesc(savingsId).get(1);
                existing.setRate(new BigDecimal("2"));
                interestRates.save(existing);
            }
            ImportSession session =
                    importService.startImport(upload, userId, null, "interest.json");
            awaitParsed(session.getId());
            importService.confirmImport(session.getId(), userId, null, Map.of(), true);
            com.fasterxml.jackson.databind.JsonNode metadata =
                    json.readTree(importService.getSession(session.getId(), userId).getMetadata())
                            .path("skroogeMetadata");
            assertThat(metadata.path("sourceInterestRateCount").asInt()).isEqualTo(3);
            assertThat(metadata.path("importedInterestRateCount").asInt())
                    .isEqualTo(attempt == 0 ? 2 : 0);
            assertThat(metadata.path("existingInterestRateCount").asInt())
                    .isEqualTo(attempt == 0 ? 0 : attempt == 1 ? 2 : 1);
            assertThat(metadata.path("skippedInterestRateCount").asInt())
                    .isEqualTo(attempt == 2 ? 2 : 1);
            Account savings =
                    accountRepository.findByUserId(userId).stream()
                            .filter(a -> "Savings".equals(a.getName()))
                            .findFirst()
                            .orElseThrow();
            savingsId = savings.getId();
            assertThat(savings.getIsInterestEnabled()).isTrue();
            assertThat(savings.getInterestPeriod())
                    .isEqualTo(org.openfinance.entity.InterestPeriod.ANNUAL);
            assertThat(savings.getBalance()).isEqualByComparingTo("200");
            List<org.openfinance.entity.InterestRateVariation> rates =
                    interestRates.findByAccountIdOrderByValidFromDesc(savingsId);
            assertThat(rates).hasSize(2);
            assertThat(rates.getFirst().getRate()).isZero();
            assertThat(rates.getFirst().getDayCountBasis())
                    .isEqualTo(org.openfinance.entity.InterestDayCountBasis.FORTNIGHT_24);
            assertThat(rates.get(1).getCreditValueDateMode())
                    .isEqualTo(org.openfinance.entity.InterestValueDateMode.FORTNIGHT);
            assertThat(rates.get(1).getDebitValueDateMode())
                    .isEqualTo(org.openfinance.entity.InterestValueDateMode.DAYS_2);
            assertThat(rates.get(1).getRate())
                    .isEqualByComparingTo(attempt == 2 ? "2" : "1.123456789012345678");
            assertThat(transactionRepository.countByUserId(userId)).isEqualTo(5);
        }
    }

    private Long userId;

    @BeforeEach
    void setUp() {
        databaseCleanupService.execute();

        // Offline FX: same-currency rows need no conversion; account creation still asks for a
        // rate.
        lenient()
                .when(exchangeRateService.getExchangeRate(anyString(), anyString(), any()))
                .thenReturn(BigDecimal.ONE);
        lenient()
                .when(exchangeRateService.convert(any(), anyString(), anyString()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        lenient()
                .when(exchangeRateService.convert(any(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> invocation.getArgument(0));

        userService.registerUser(
                UserRegistrationRequest.builder()
                        .username("importer")
                        .email("importer@example.com")
                        .password("Password123!")
                        .masterPassword("Master123!")
                        .skipSeeding(true)
                        .build());

        User user = userRepository.findByUsername("importer").orElseThrow();
        userId = user.getId();

        LoginResponse login =
                authService.login(
                        LoginRequest.builder()
                                .username("importer")
                                .password("Password123!")
                                .masterPassword("Master123!")
                                .build());
        SecretKey key =
                encryptionKeyCache
                        .getKeyBySessionToken(login.getEncryptionKey())
                        .orElseThrow(
                                () -> new IllegalStateException("No encryption key for session"));
        EncryptionContext.setKey(key);
    }

    @AfterEach
    void tearDown() {
        EncryptionContext.clear();
    }

    @Test
    void reviewedPayeeTagsAndSplitsSurviveSavingAndConfirmation() throws Exception {
        String source =
                """
                {"account":[{"id":10,"t_name":"Checking","t_type":"C"}],
                 "unit":[{"id":1,"t_name":"Euro","t_symbol":"€","t_type":"1"}],
                 "payee":[{"id":1,"t_name":"FACTURE CARTE"}],
                 "operation":[{"id":1,"rd_account_id":10,"rc_unit_id":1,"r_payee_id":1,
                               "d_date":"2024-10-07","t_comment":"DU 071026 UBER"}],
                 "suboperation":[{"id":1,"rd_operation_id":1,"f_value":"-10"}]}
                """;
        String upload =
                fileStorageService.storeFile(
                        new MockMultipartFile(
                                "file",
                                "card.json",
                                "application/json",
                                source.getBytes(StandardCharsets.UTF_8)),
                        userId);
        ImportSession session = importService.startImport(upload, userId, null, "card.json");
        awaitParsed(session.getId());
        List<ImportedTransaction> rows = importService.reviewTransactions(session.getId(), userId);
        assertThat(rows).hasSize(1);
        ImportedTransaction row = rows.getFirst();
        assertThat(row.getPayee()).isEqualTo("FACTURE CARTE");
        assertThat(row.statementDescription()).isEqualTo("FACTURE CARTE");
        assertThat(row.getMemo()).isEqualTo("DU 071026 UBER");
        row.setPayee("Uber");
        row.setTags(List.of("Receipt"));
        row.setSplits(
                List.of(
                        ImportedTransaction.SplitEntry.builder()
                                .amount(new BigDecimal("3.75"))
                                .category("Travel")
                                .memo("Fare")
                                .tag("Work")
                                .build(),
                        ImportedTransaction.SplitEntry.builder()
                                .amount(new BigDecimal("6.25"))
                                .category("Food")
                                .memo("Meal")
                                .tag("Personal")
                                .build()));
        importService.updateParsedTransactions(session.getId(), rows, userId);
        ImportedTransaction reviewed =
                importService.reviewTransactions(session.getId(), userId).getFirst();
        assertThat(reviewed.getPayee()).isEqualTo("Uber");
        assertThat(reviewed.getTags()).containsExactly("Receipt");
        assertThat(reviewed.getSplits()).isEqualTo(row.getSplits());
        importService.confirmImport(session.getId(), userId, null, Map.of(), true);
        assertThat(transactionRepository.findByUserId(userId))
                .singleElement()
                .satisfies(
                        tx -> {
                            assertThat(tx.getPayee()).isEqualTo("Uber");
                            assertThat(tx.getDescription()).isEqualTo("FACTURE CARTE");
                            assertThat(tx.getNotes()).isEqualTo("DU 071026 UBER");
                            assertThat(tx.getPayeeId()).isNotNull();
                            assertThat(tx.getTags()).isEqualTo("Receipt");
                            List<org.openfinance.entity.TransactionSplit> splits =
                                    splitRepository.findByTransactionIdOrderById(tx.getId());
                            assertThat(splits).hasSize(2);
                            assertThat(splits.getFirst().getAmount()).isEqualByComparingTo("3.75");
                            assertThat(splits.getLast().getAmount()).isEqualByComparingTo("6.25");
                            assertThat(splits)
                                    .extracting(
                                            org.openfinance.entity.TransactionSplit::getDescription)
                                    .containsExactly("Fare", "Meal");
                            assertThat(splits)
                                    .extracting(org.openfinance.entity.TransactionSplit::getTags)
                                    .containsExactly("Work", "Personal");
                        });
    }

    @Test
    @DisplayName("Should persist expected balances, native currencies, and transaction count")
    void shouldImportSyntheticExportEndToEnd() throws Exception {
        // 1. Store the synthetic export and run the real async parse to completion.
        String uploadId =
                fileStorageService.storeFile(
                        new MockMultipartFile(
                                "file",
                                "synthetic_skrooge.json",
                                "application/json",
                                syntheticSkroogeJson().getBytes(StandardCharsets.UTF_8)),
                        userId);

        ImportSession session =
                importService.startImport(uploadId, userId, null, "synthetic_skrooge.json");
        awaitParsed(session.getId());

        // 2. Run the real confirm path: account creation + transaction persistence + recalculation.
        importService.confirmImport(session.getId(), userId, null, Map.of(), true);

        // 3. Assert the persisted transaction count:
        //    groceries(1) + transfer(2 rows) + XOF income(1) + share buy(1) = 5.
        //    (Synthetic opening-balance rows are not persisted as transactions.)
        assertThat(transactionRepository.countByUserId(userId)).isEqualTo(5L);

        assertThat(transactionRepository.findByUserId(userId))
                .filteredOn(tx -> "skrooge:operation:2".equals(tx.getExternalReference()))
                .singleElement()
                .satisfies(
                        tx -> {
                            assertThat(tx.getTags()).isNullOrEmpty();
                            assertThat(splitRepository.findByTransactionIdOrderById(tx.getId()))
                                    .extracting(org.openfinance.entity.TransactionSplit::getTags)
                                    .containsExactly("Holiday", "Work trip");
                        });
        assertThat(transactionRepository.findByUserId(userId))
                .filteredOn(tx -> tx.getTransferId() != null)
                .extracting(org.openfinance.entity.Transaction::getTags)
                .containsExactlyInAnyOrder("Holiday", "Work trip");
        assertThat(categoryRepository.findByUserId(userId))
                .isNotEmpty()
                .allSatisfy(category -> assertThat(category.getIcon()).isEqualTo("📁"));

        // 4. Assert each persisted account's native currency and reconciled balance.
        Map<String, Account> byName = new LinkedHashMap<>();
        List<Account> accounts = accountRepository.findByUserId(userId);
        for (Account account : accounts) {
            byName.put(account.getName(), account);
        }

        Map<String, ExpectedAccount> expected = new LinkedHashMap<>();
        expected.put("Checking", new ExpectedAccount("750.00", "EUR")); // 1000 opening − 50 − 200
        expected.put("Savings", new ExpectedAccount("200.00", "EUR")); // +200 transfer in
        expected.put("CFA Wallet", new ExpectedAccount("10000.00", "XOF")); // native XOF income
        expected.put(
                "Crypto", new ExpectedAccount("0.00", "EUR")); // holdings are separate from cash

        assertThat(byName.keySet())
                .as("persisted account names")
                .containsExactlyInAnyOrderElementsOf(expected.keySet());

        expected.forEach(
                (name, exp) -> {
                    Account account = byName.get(name);
                    assertThat(account.getCurrency())
                            .as("native currency of %s", name)
                            .isEqualTo(exp.currency());
                    assertThat(account.getBalance().setScale(2, RoundingMode.HALF_UP))
                            .as("persisted balance of %s", name)
                            .isCloseTo(new BigDecimal(exp.balance()), within(TOLERANCE));
                });
        assertThat(assets.findByUserId(userId))
                .singleElement()
                .satisfies(
                        asset -> {
                            assertThat(asset.getQuantity()).isEqualByComparingTo("0.01");
                            assertThat(asset.getCurrentPrice()).isEqualByComparingTo("50000");
                            assertThat(
                                            accountsService
                                                    .getAccountById(asset.getAccountId(), userId)
                                                    .getBalance())
                                    .isEqualByComparingTo("500");
                        });
    }

    @Test
    void retainsSourceAmountsThroughImportAndMetadataOnlyTransferEdit() throws Exception {
        com.fasterxml.jackson.databind.ObjectMapper json =
                new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode source =
                (com.fasterxml.jackson.databind.node.ObjectNode)
                        json.readTree(syntheticSkroogeJson());
        ((com.fasterxml.jackson.databind.node.ObjectNode) source.path("operation").get(3))
                .put("rd_account_id", 30);
        ((com.fasterxml.jackson.databind.node.ObjectNode) source.path("suboperation").get(3))
                .put("f_value", "-500");
        ((com.fasterxml.jackson.databind.node.ObjectNode) source.path("suboperation").get(4))
                .put("f_value", "500");
        com.fasterxml.jackson.databind.node.ArrayNode operations =
                (com.fasterxml.jackson.databind.node.ArrayNode) source.path("operation");
        operations
                .addObject()
                .put("id", 7)
                .put("rd_account_id", 30)
                .put("d_date", "0000-00-00")
                .put("rc_unit_id", 4);
        operations
                .addObject()
                .put("id", 8)
                .put("rd_account_id", 30)
                .put("d_date", "2024-01-15")
                .put("rc_unit_id", 1);
        com.fasterxml.jackson.databind.node.ArrayNode parts =
                (com.fasterxml.jackson.databind.node.ArrayNode) source.path("suboperation");
        parts.addObject().put("id", 71).put("rd_operation_id", 7).put("f_value", "1");
        parts.addObject()
                .put("id", 81)
                .put("rd_operation_id", 8)
                .put("r_category_id", 101)
                .put("f_value", "2");
        ((com.fasterxml.jackson.databind.node.ArrayNode) source.path("unitvalue"))
                .addObject()
                .put("id", 4)
                .put("rd_unit_id", 4)
                .put("d_date", "2026-10-17")
                .put("f_quantity", "0.001524490197");
        String uploadId =
                fileStorageService.storeFile(
                        new MockMultipartFile(
                                "file",
                                "source_amounts.json",
                                "application/json",
                                json.writeValueAsBytes(source)),
                        userId);
        ImportSession session =
                importService.startImport(uploadId, userId, null, "source_amounts.json");
        awaitParsed(session.getId());
        importService.confirmImport(session.getId(), userId, null, Map.of(), true);

        List<org.openfinance.entity.Transaction> rows = transactionRepository.findByUserId(userId);
        assertThat(rows).hasSize(6);
        org.openfinance.entity.Transaction debit =
                rows.stream()
                        .filter(tx -> "skrooge:operation:3".equals(tx.getExternalReference()))
                        .findFirst()
                        .orElseThrow();
        org.openfinance.entity.Transaction credit =
                rows.stream()
                        .filter(tx -> "skrooge:operation:4".equals(tx.getExternalReference()))
                        .findFirst()
                        .orElseThrow();
        BigDecimal expectedCredit =
                new BigDecimal("500")
                        .divide(
                                new BigDecimal("0.001524490197"),
                                18,
                                java.math.RoundingMode.HALF_UP);
        assertThat(credit.getCurrency()).isEqualTo("XOF");
        assertThat(credit.getAmount()).isEqualByComparingTo(expectedCredit);
        assertThat(credit.getOriginalAmount()).isEqualByComparingTo("500");
        assertThat(credit.getOriginalCurrency()).isEqualTo("EUR");
        assertThat(credit.getConversionRate())
                .isEqualByComparingTo(expectedCredit.divide(new BigDecimal("500")));
        assertThat(rows)
                .filteredOn(tx -> "skrooge:operation:8".equals(tx.getExternalReference()))
                .singleElement()
                .satisfies(
                        tx -> {
                            assertThat(tx.getOriginalAmount()).isEqualByComparingTo("2");
                            assertThat(tx.getOriginalCurrency()).isEqualTo("EUR");
                        });
        assertThat(rows)
                .filteredOn(tx -> "skrooge:operation:6".equals(tx.getExternalReference()))
                .singleElement()
                .satisfies(tx -> assertThat(tx.getOriginalAmount()).isNull());
        // Unchanged reimports remain duplicates despite now carrying additional FX metadata.
        ImportSession repeat =
                importService.startImport(uploadId, userId, null, "source_amounts.json");
        awaitParsed(repeat.getId());
        importService.confirmImport(repeat.getId(), userId, null, Map.of(), true);
        assertThat(transactionRepository.countByUserId(userId)).isEqualTo(6);
        BigDecimal beforeBalance =
                accountRepository.findById(credit.getAccountId()).orElseThrow().getBalance();
        org.openfinance.dto.TransactionResponse response =
                transactions.updateTransfer(
                        debit.getTransferId(),
                        userId,
                        org.openfinance.dto.TransferUpdateRequest.builder()
                                .fromAccountId(debit.getAccountId())
                                .toAccountId(credit.getAccountId())
                                .amount(debit.getAmount())
                                .currency(debit.getCurrency())
                                .date(debit.getDate())
                                .description("Renamed imported transfer")
                                .build());
        assertThat(response.getTransferAmount()).isEqualByComparingTo(expectedCredit);
        org.openfinance.entity.Transaction saved =
                transactionRepository.findById(credit.getId()).orElseThrow();
        assertThat(saved.getAmount()).isEqualByComparingTo(expectedCredit);
        assertThat(saved.getOriginalAmount()).isEqualByComparingTo("500");
        assertThat(accountRepository.findById(credit.getAccountId()).orElseThrow().getBalance())
                .isEqualByComparingTo(beforeBalance);
        assertThat(transactions.getTransactionsByAccount(userId, debit.getAccountId()))
                .filteredOn(tx -> tx.getId().equals(debit.getId()))
                .singleElement()
                .satisfies(
                        tx ->
                                assertThat(tx.getTransferAmount())
                                        .isEqualByComparingTo(expectedCredit));
    }

    /** Waits for the async parse to reach PARSED, failing fast on FAILED or timeout. */
    @Test
    void persistsRulesOnlyOnConfirmationAndReimportPreservesRulesAndAccountNotes()
            throws Exception {
        org.openfinance.entity.Category parent =
                categoryRepository.save(
                        org.openfinance.entity.Category.builder()
                                .userId(userId)
                                .name("Maison")
                                .isSystem(false)
                                .build());
        org.openfinance.entity.Category mapped =
                categoryRepository.save(
                        org.openfinance.entity.Category.builder()
                                .userId(userId)
                                .name("Ménage")
                                .parentId(parent.getId())
                                .isSystem(false)
                                .build());
        com.fasterxml.jackson.databind.ObjectMapper json =
                new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode source =
                (com.fasterxml.jackson.databind.node.ObjectNode)
                        json.readTree(syntheticSkroogeJson());
        ((com.fasterxml.jackson.databind.node.ObjectNode) source.path("account").get(0))
                .put("t_comment", "Original account notes")
                .put("t_agency_address", "12 High Street");
        ((com.fasterxml.jackson.databind.node.ArrayNode) source.path("category"))
                .addObject()
                .put("id", 999)
                .put("rd_category_id", 0)
                .put("t_name", "Rule only")
                .put("t_fullname", "Rule only");
        source.putArray("rule")
                .addObject()
                .put("id", 7)
                .put("t_action_type", "U")
                .put(
                        "t_definition",
                        "<element><!--OR--><element><!--AND--><element attribute=\"t_PAYEE\" operator=\"#ATT#='#V1S#'\" value=\"Coffee shop\"/></element></element>")
                .put(
                        "t_action_definition",
                        "<element><!--OR--><element><!--AND--><element attribute=\"t_REALCATEGORY\" operator=\"#ATT#='#V1S#'\" value=\"Rule only\"/></element></element>");
        for (int attempt = 0; attempt < 2; attempt++) {
            String upload =
                    fileStorageService.storeFile(
                            new MockMultipartFile(
                                    "file",
                                    "rules.json",
                                    "application/json",
                                    json.writeValueAsBytes(source)),
                            userId);
            ImportSession session = importService.startImport(upload, userId, null, "rules.json");
            awaitParsed(session.getId());
            assertThat(rules.getRulesForUser(userId)).hasSize(attempt);
            importService.confirmImport(
                    session.getId(), userId, null, Map.of("Rule only", mapped.getId()), true);
            assertThat(rules.getRulesForUser(userId)).hasSize(1);
        }
        Account checking =
                accountRepository.findByUserId(userId).stream()
                        .filter(a -> a.getName().equals("Checking"))
                        .findFirst()
                        .orElseThrow();
        assertThat(checking.getDescription()).isEqualTo("Original account notes\n12 High Street");
        assertThat(transactionRepository.countByUserId(userId)).isEqualTo(5);
        org.openfinance.dto.ImportedTransaction matching =
                org.openfinance.dto.ImportedTransaction.builder()
                        .payee("Coffee shop")
                        .memo("Receipt")
                        .amount(new BigDecimal("-5"))
                        .build();
        org.openfinance.dto.ImportedTransaction nonmatching =
                org.openfinance.dto.ImportedTransaction.builder()
                        .payee("Other shop")
                        .memo("Coffee shop")
                        .amount(new BigDecimal("-5"))
                        .build();
        assertThat(rules.applyRules(List.of(matching, nonmatching), userId)).containsExactly(0);
        assertThat(matching.getCategory()).isEqualTo("Maison:Ménage");
        assertThat(nonmatching.getCategory()).isNull();
    }

    @Test
    void importsRealFixtureIncludingMappedRulesAndAgencyAddresses() throws Exception {
        byte[] source =
                java.nio.file.Files.readAllBytes(
                        java.nio.file.Path.of("docs/sample/json/export_anonymized.json"));
        String upload =
                fileStorageService.storeFile(
                        new MockMultipartFile("file", "export.json", "application/json", source),
                        userId);
        ImportSession session = importService.startImport(upload, userId, null, "export.json");
        awaitParsed(session.getId());
        ImportSession completed =
                importService.confirmImport(session.getId(), userId, null, Map.of(), true);
        assertThat(completed.getStatus()).isEqualTo(ImportStatus.COMPLETED);
        assertThat(completed.getErrorCount()).isZero();
        assertThat(rules.getRulesForUser(userId)).hasSize(29);
        com.fasterxml.jackson.databind.JsonNode metadata =
                new com.fasterxml.jackson.databind.ObjectMapper()
                        .readTree(completed.getMetadata())
                        .path("skroogeMetadata");
        assertThat(metadata.path("sourceRuleCount").asInt()).isEqualTo(31);
        assertThat(metadata.path("importedRuleCount").asInt()).isEqualTo(29);
        assertThat(metadata.path("skippedRuleCount").asInt()).isEqualTo(2);
        com.fasterxml.jackson.databind.JsonNode root =
                new com.fasterxml.jackson.databind.ObjectMapper().readTree(source);
        for (com.fasterxml.jackson.databind.JsonNode account : root.path("account")) {
            String address = account.path("t_agency_address").asText().trim();
            if (!address.isEmpty()) {
                assertThat(accountRepository.findByUserId(userId))
                        .filteredOn(a -> a.getName().equals(account.path("t_name").asText()))
                        .singleElement()
                        .satisfies(a -> assertThat(a.getDescription()).contains(address));
            }
        }
    }

    @Test
    void importsLatestSnapshotHoldingsWithoutRevaluingTransactions() throws Exception {
        java.nio.file.Path fixture = java.nio.file.Path.of("samples/latest_3.json");
        org.junit.jupiter.api.Assumptions.assumeTrue(java.nio.file.Files.exists(fixture));
        byte[] data = java.nio.file.Files.readAllBytes(fixture);
        Map<String, String> expected =
                Map.of(
                        "BTC",
                        "121.69",
                        "Crypto ADA",
                        "0.00",
                        "Crypto BCH",
                        "0.00",
                        "Crypto DOGE",
                        "1.09",
                        "Crypto SOL",
                        "0.00");
        Map<String, String> historical =
                Map.of(
                        "BTC",
                        "321.90",
                        "Crypto ADA",
                        "1.03",
                        "Crypto BCH",
                        "-28.88",
                        "Crypto DOGE",
                        "60.78",
                        "Crypto SOL",
                        "58.04");
        for (int attempt = 0; attempt < 2; attempt++) {
            ImportSession completed = importData("latest_3.json", data);
            assertThat(completed.getErrorCount()).isZero();
            if (attempt == 1) assertThat(completed.getImportedCount()).isZero();
            for (Account account : accountRepository.findByUserId(userId)) {
                if (!expected.containsKey(account.getName())) continue;
                assertThat(
                                accountsService
                                        .getAccountById(account.getId(), userId)
                                        .getBalance()
                                        .setScale(2, RoundingMode.HALF_UP))
                        .as("cash plus holdings for %s", account.getName())
                        .isEqualByComparingTo(expected.get(account.getName()));
                BigDecimal total =
                        transactionRepository.findActiveByAccountId(account.getId()).stream()
                                .map(
                                        tx ->
                                                tx.getType()
                                                                == org.openfinance.entity
                                                                        .TransactionType.INCOME
                                                        ? tx.getAmount()
                                                        : tx.getAmount().negate())
                                .reduce(BigDecimal.ZERO, BigDecimal::add);
                assertThat(total.setScale(2, RoundingMode.HALF_UP))
                        .as("unchanged historical values for %s", account.getName())
                        .isEqualByComparingTo(historical.get(account.getName()));
                assertThat(assets.findByAccountId(account.getId())).hasSize(1);
                assertThat(transactionRepository.findActiveByAccountId(account.getId()))
                        .filteredOn(tx -> tx.getInvestmentQuantity() != null)
                        .allSatisfy(
                                tx -> {
                                    assertThat(tx.getAssetId()).isNotNull();
                                    assertThat(tx.getBalanceAmount()).isZero();
                                });
            }
        }
    }

    @Test
    void keepsOpeningUnitsAndSoldPositionsSeparateFromCash() throws Exception {
        String source =
                """
                {"account":[{"id":1,"t_name":"Holdings","t_type":"A","t_close":false}],
                 "unit":[{"id":1,"t_name":"Euro (EUR)","t_symbol":"EUR","t_type":"1"},
                         {"id":2,"t_name":"Coin","t_symbol":"COIN","t_type":"C","rd_unit_id":1}],
                 "unitvalue":[{"rd_unit_id":2,"d_date":"2024-01-01","f_quantity":10},
                              {"rd_unit_id":2,"d_date":"2024-02-01","f_quantity":12},
                              {"rd_unit_id":2,"d_date":"2024-03-01","f_quantity":30}],
                 "operation":[{"id":1,"rd_account_id":1,"d_date":"0000-00-00","rc_unit_id":2},
                              {"id":2,"rd_account_id":1,"d_date":"0000-00-00","rc_unit_id":1},
                              {"id":3,"rd_account_id":1,"d_date":"2024-01-01","rc_unit_id":2,"t_comment":"Buy"},
                              {"id":4,"rd_account_id":1,"d_date":"2024-02-01","rc_unit_id":2,"t_comment":"Sell"}],
                 "suboperation":[{"id":1,"rd_operation_id":1,"f_value":1},
                                 {"id":2,"rd_operation_id":2,"f_value":5},
                                 {"id":3,"rd_operation_id":3,"f_value":2},
                                 {"id":4,"rd_operation_id":4,"f_value":-3}]}
                """;
        for (int i = 0; i < 2; i++) {
            assertThat(
                            importData("holdings.json", source.getBytes(StandardCharsets.UTF_8))
                                    .getErrorCount())
                    .isZero();
            org.openfinance.entity.Asset asset = assets.findByUserId(userId).getFirst();
            assertThat(asset.getQuantity()).isZero();
            assertThat(asset.getTotalCost()).isZero();
            assertThat(accountsService.getAccountById(asset.getAccountId(), userId).getBalance())
                    .isEqualByComparingTo("5");
            List<org.openfinance.entity.Transaction> ledger =
                    transactionRepository.findByUserId(userId);
            assertThat(ledger).hasSize(2);
            assertThat(
                            org.openfinance.util.InvestmentHoldings.at(
                                            asset, ledger, java.time.LocalDate.of(2024, 1, 15))
                                    .quantity())
                    .isEqualByComparingTo("3");
            assertThat(
                            org.openfinance.util.InvestmentHoldings.at(
                                            asset, ledger, java.time.LocalDate.of(2024, 1, 15))
                                    .cost())
                    // Currency-style C units retain the parser's existing monetary conversion.
                    .isEqualByComparingTo("90");
        }
        org.openfinance.entity.Transaction sale =
                transactionRepository.findByUserId(userId).stream()
                        .filter(tx -> tx.getInvestmentQuantity().signum() < 0)
                        .findFirst()
                        .orElseThrow();
        transactions.deleteTransaction(sale.getId(), userId);
        assertThat(assets.findByUserId(userId).getFirst().getQuantity()).isEqualByComparingTo("3");
        assertThat(accountsService.getAccountById(sale.getAccountId(), userId).getBalance())
                .isEqualByComparingTo("95");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"qif", "ofx"})
    void importsTradeCashAndUnitsInQifAndOfx(String format) throws Exception {
        String source =
                format.equals("qif")
                        ? """
                !Account
                NBroker
                TInvst
                ^
                !Type:Invst
                D01/01/2024
                NXIn
                PDeposit
                T1000
                ^
                D01/02/2024
                NBuy
                YFUND
                Q2
                I100
                T201
                ^
                D01/03/2024
                NSell
                YFUND
                Q1
                I120
                T120
                ^
                D01/04/2024
                NReinvDiv
                YFUND
                Q0.5
                I100
                T50
                ^
                """
                        : """
                <OFX><INVSTMTMSGSRSV1><INVSTMTTRNRS><INVSTMTRS>
                <CURDEF>EUR</CURDEF><INVACCTFROM><ACCTID>Broker</ACCTID></INVACCTFROM><INVTRANLIST>
                <INVBANKTRAN><STMTTRN><DTPOSTED>20240101</DTPOSTED><TRNAMT>1000</TRNAMT><FITID>deposit</FITID><NAME>Deposit</NAME></STMTTRN></INVBANKTRAN>
                <BUYSTOCK><INVBUY><INVTRAN><DTTRADE>20240102</DTTRADE><FITID>buy</FITID></INVTRAN>
                <SECID><UNIQUEID>FUND</UNIQUEID><UNIQUEIDTYPE>TICKER</UNIQUEIDTYPE></SECID><UNITS>2</UNITS><UNITPRICE>100</UNITPRICE><TOTAL>-201</TOTAL></INVBUY></BUYSTOCK>
                <SELLSTOCK><INVSELL><INVTRAN><DTTRADE>20240103</DTTRADE><FITID>sell</FITID></INVTRAN>
                <SECID><UNIQUEID>FUND</UNIQUEID><UNIQUEIDTYPE>TICKER</UNIQUEIDTYPE></SECID><UNITS>-1</UNITS><UNITPRICE>120</UNITPRICE><TOTAL>120</TOTAL></INVSELL></SELLSTOCK>
                <REINVEST><INVTRAN><DTTRADE>20240104</DTTRADE><FITID>reinvest</FITID></INVTRAN>
                <SECID><UNIQUEID>FUND</UNIQUEID><UNIQUEIDTYPE>TICKER</UNIQUEIDTYPE></SECID><UNITS>0.5</UNITS><UNITPRICE>100</UNITPRICE><TOTAL>-50</TOTAL></REINVEST>
                </INVTRANLIST></INVSTMTRS></INVSTMTTRNRS></INVSTMTMSGSRSV1></OFX>
                """;
        for (int i = 0; i < 2; i++) {
            ImportSession completed =
                    importData("trades." + format, source.getBytes(StandardCharsets.UTF_8));
            assertThat(completed.getErrorCount()).isZero();
            assertThat(transactionRepository.findByUserId(userId)).hasSize(4);
            assertThat(assets.findByUserId(userId))
                    .singleElement()
                    .satisfies(
                            asset -> {
                                assertThat(asset.getQuantity()).isEqualByComparingTo("1.5");
                                assertThat(asset.getCurrentPrice()).isEqualByComparingTo("100");
                                assertThat(
                                                accountRepository
                                                        .findById(asset.getAccountId())
                                                        .orElseThrow()
                                                        .getBalance())
                                        .isEqualByComparingTo("919");
                                assertThat(
                                                accountsService
                                                        .getAccountById(
                                                                asset.getAccountId(), userId)
                                                        .getBalance())
                                        .isEqualByComparingTo("1069");
                            });
        }
        assertThat(netWorth.calculateNetWorth(userId, java.time.LocalDate.now(), "EUR"))
                .isEqualByComparingTo("1069");
        Long holdingId = assets.findByUserId(userId).getFirst().getId();
        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> assetService.deleteAsset(holdingId, userId))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () ->
                                assetService.updateAsset(
                                        holdingId,
                                        userId,
                                        org.openfinance.dto.AssetRequest.builder()
                                                .quantity(new BigDecimal("42"))
                                                .build()))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
        assertThat(
                        dashboard
                                .getCashFlow(
                                        userId,
                                        java.time.LocalDate.of(2024, 1, 1),
                                        java.time.LocalDate.of(2024, 1, 31))
                                .get("netCashFlow"))
                .isEqualByComparingTo("919");
        org.openfinance.entity.Transaction purchase =
                transactionRepository.findByUserId(userId).stream()
                        .filter(
                                tx ->
                                        tx.getInvestmentQuantity() != null
                                                && tx.getInvestmentQuantity()
                                                                .compareTo(new BigDecimal("2"))
                                                        == 0)
                        .findFirst()
                        .orElseThrow();
        org.openfinance.dto.TransactionRequest edit =
                org.openfinance.dto.TransactionRequest.builder()
                        .accountId(purchase.getAccountId())
                        .type(purchase.getType())
                        .date(purchase.getDate())
                        .amount(purchase.getAmount())
                        .currency(purchase.getCurrency())
                        .notes("Reviewed purchase")
                        .build();
        transactions.updateTransaction(purchase.getId(), userId, edit);
        assertThat(transactionRepository.findById(purchase.getId()).orElseThrow().getAssetId())
                .isEqualTo(purchase.getAssetId());
        edit.setAmount(purchase.getAmount().add(BigDecimal.ONE));
        edit.setInvestment(
                org.openfinance.dto.InvestmentMovementRequest.builder()
                        .assetId(holdingId)
                        .operation(org.openfinance.dto.InvestmentMovementRequest.Operation.BUY)
                        .quantity(new BigDecimal("3"))
                        .build());
        transactions.updateTransaction(purchase.getId(), userId, edit);
        assertThat(assets.findById(holdingId).orElseThrow().getQuantity())
                .isEqualByComparingTo("2.5");
        assertThat(accountRepository.findById(purchase.getAccountId()).orElseThrow().getBalance())
                .isEqualByComparingTo("918");
        importData("trades." + format, source.getBytes(StandardCharsets.UTF_8));
        assertThat(assets.findById(holdingId).orElseThrow().getQuantity())
                .isEqualByComparingTo("2.5");
        assertThat(
                        transactionRepository
                                .findById(purchase.getId())
                                .orElseThrow()
                                .getInvestmentQuantity())
                .isEqualByComparingTo("3");
    }

    @Test
    void doesNotCreateHoldingsForInvestmentRowsExcludedDuringReview() throws Exception {
        String upload =
                fileStorageService.storeFile(
                        new MockMultipartFile(
                                "file",
                                "selection.json",
                                "application/json",
                                syntheticSkroogeJson().getBytes(StandardCharsets.UTF_8)),
                        userId);
        ImportSession session = importService.startImport(upload, userId, null, "selection.json");
        awaitParsed(session.getId());
        List<org.openfinance.dto.ImportedTransaction> selected =
                importService.reviewTransactions(session.getId(), userId).stream()
                        .filter(tx -> tx.getInvestmentQuantity() == null)
                        .toList();
        importService.updateParsedTransactions(session.getId(), selected, userId);
        assertThat(
                        importService
                                .confirmImport(session.getId(), userId, null, Map.of(), true)
                                .getErrorCount())
                .isZero();
        assertThat(assets.findByUserId(userId)).isEmpty();
    }

    @Test
    void refusesIncompleteInvestmentHistoryWithoutCommittingCashOrHoldings() {
        String source =
                """
                !Account
                NIncomplete broker
                TInvst
                ^
                !Type:Invst
                D01/02/2024
                NSell
                YFUND
                Q2
                I100
                T200
                ^
                """;
        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> importData("incomplete.qif", source.getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(RuntimeException.class);
        assertThat(assets.findByUserId(userId)).isEmpty();
        assertThat(transactionRepository.findByUserId(userId)).isEmpty();
    }

    private ImportSession importData(String name, byte[] data) throws Exception {
        String upload =
                fileStorageService.storeFile(
                        new MockMultipartFile("file", name, "application/octet-stream", data),
                        userId);
        ImportSession session = importService.startImport(upload, userId, null, name);
        awaitParsed(session.getId());
        importService.updateParsedTransactions(
                session.getId(), importService.reviewTransactions(session.getId(), userId), userId);
        return importService.confirmImport(session.getId(), userId, null, Map.of(), true);
    }

    private void awaitParsed(Long sessionId) throws InterruptedException {
        for (int attempt = 0; attempt < 80; attempt++) {
            ImportStatus status = importService.getSession(sessionId, userId).getStatus();
            if (status == ImportStatus.PARSED || status == ImportStatus.REVIEWING) {
                return;
            }
            if (status == ImportStatus.FAILED) {
                throw new IllegalStateException("Import parsing failed for session " + sessionId);
            }
            Thread.sleep(100);
        }
        throw new IllegalStateException("Timed out waiting for parse of session " + sessionId);
    }

    /**
     * A minimal but representative Skrooge export covering: an EUR checking account with an opening
     * balance and an expense, an intra-EUR transfer to a savings account, a native-XOF income row,
     * and a share (investment) purchase priced in EUR.
     */
    private String syntheticSkroogeJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Savings", "t_type": "S", "t_number": "SAV", "t_close": false },
                    { "id": 30, "rd_bank_id": 1, "t_name": "CFA Wallet", "t_type": "C", "t_number": "CFA", "t_close": false },
                    { "id": 40, "rd_bank_id": 1, "t_name": "Crypto", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [
                    { "id": 100, "rd_category_id": 0, "t_name": "Groceries", "t_fullname": "Food:Groceries" },
                    { "id": 200, "rd_category_id": 0, "t_name": "Transfer", "t_fullname": "Transfer" },
                    { "id": 101, "rd_category_id": 0, "t_name": "Salary", "t_fullname": "Salary" },
                    { "id": 102, "rd_category_id": 0, "t_name": "Investment", "t_fullname": "Investment" }
                  ],
                  "payee": [
                    { "id": 1, "t_name": "Market" },
                    { "id": 2, "t_name": "TransferDesk" },
                    { "id": 3, "t_name": "Broker" }
                  ],
                  "refund": [
                    { "id": 7, "t_name": "Holiday" },
                    { "id": 8, "t_name": "Work trip" }
                  ],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 4, "t_name": "Franc CFA (XOF)", "t_symbol": "CFA", "t_internet_code": "XOF/EUR", "t_type": "2", "rd_unit_id": 1 },
                    { "id": 5, "t_name": "Test Share", "t_symbol": "TST", "t_internet_code": "", "t_type": "S", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "CARD", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 10, "d_date": "2024-01-12", "i_group_id": 99, "r_payee_id": 2, "t_mode": "TRANSFER", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 4, "rd_account_id": 20, "d_date": "2024-01-12", "i_group_id": 99, "r_payee_id": 2, "t_mode": "TRANSFER", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 5, "rd_account_id": 30, "d_date": "2024-01-15", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Deposit", "t_status": "Y", "rc_unit_id": 4 },
                    { "id": 6, "rd_account_id": 40, "d_date": "2024-06-15", "i_group_id": 0, "r_payee_id": 3, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 5 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "1000.00" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-30.00", "r_refund_id": 7 },
                    { "id": 22, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-20.00", "r_refund_id": 8 },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 200, "f_value": "-200.00", "r_refund_id": 7 },
                    { "id": 41, "rd_operation_id": 4, "r_category_id": 200, "f_value": "200.00", "r_refund_id": 8 },
                    { "id": 51, "rd_operation_id": 5, "r_category_id": 101, "f_value": "10000.00" },
                    { "id": 61, "rd_operation_id": 6, "r_category_id": 102, "f_value": "0.01" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 4, "d_date": "2024-01-01", "f_quantity": 0.0015 },
                    { "id": 3, "rd_unit_id": 5, "d_date": "2024-06-01", "f_quantity": 50000 }
                  ]
                }
                """;
    }

    private record ExpectedAccount(String balance, String currency) {}
}
