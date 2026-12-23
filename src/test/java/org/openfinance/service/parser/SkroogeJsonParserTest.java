package org.openfinance.service.parser;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.dto.SkroogeImportMetadata;
import org.openfinance.dto.SkroogeImportParseResult;
import org.openfinance.entity.AccountType;

@DisplayName("SkroogeJsonParser Tests")
class SkroogeJsonParserTest {

    private SkroogeJsonParser parser;

    @BeforeEach
    void setUp() {
        parser = new SkroogeJsonParser(new ObjectMapper());
    }

    @ParameterizedTest
    @ValueSource(strings = {"S", "C", "O"})
    @DisplayName("Historical share and crypto quotes retain their dates and native currency")
    void preservesDatedQuotesWithoutUsingLatestCryptoOrFxRates(String unitType) throws IOException {
        String json =
                """
                {"account":[{"id":1,"t_name":"Investments","t_type":"A"}],
                 "unit":[{"id":1,"t_name":"Euro (EUR)","t_type":"1"},
                         {"id":2,"t_name":"Dollar (USD)","t_type":"2","rd_unit_id":1},
                         {"id":3,"t_name":"Coin","t_symbol":"COIN","t_type":"%s","rd_unit_id":2}],
                 "operation":[{"id":1,"rd_account_id":1,"rc_unit_id":3,"d_date":"2024-11-13","t_mode":"Buy"}],
                 "suboperation":[{"id":1,"rd_operation_id":1,"f_value":"10"}],
                 "unitvalue":[{"id":1,"rd_unit_id":2,"d_date":"2024-11-13","f_quantity":"0.90"},
                              {"id":2,"rd_unit_id":2,"d_date":"2025-01-01","f_quantity":"0.95"},
                              {"id":3,"rd_unit_id":3,"d_date":"2024-11-13","f_quantity":"1.25"},
                              {"id":4,"rd_unit_id":3,"d_date":"2025-01-01","f_quantity":"0.30"},
                              {"id":5,"rd_unit_id":3,"d_date":"2099-01-01","f_quantity":"999"}]}
                """
                        .formatted(unitType);
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "history.json");
        assertThat(result.getSkroogeMetadata().getHoldings())
                .singleElement()
                .satisfies(
                        holding -> {
                            assertThat(holding.prices())
                                    .containsExactly(
                                            new SkroogeImportMetadata.SkroogePrice(
                                                    LocalDate.of(2024, 11, 13),
                                                    new BigDecimal("1.25"),
                                                    "USD"),
                                            new SkroogeImportMetadata.SkroogePrice(
                                                    LocalDate.of(2025, 1, 1),
                                                    new BigDecimal("0.30"),
                                                    "USD"));
                        });
    }

    @ParameterizedTest
    @ValueSource(strings = {"0.123456789012345678", "\"0.123456789012345678\""})
    @DisplayName("Skrooge numeric and quoted quantities retain eighteen decimals")
    void shouldPreserveExactJsonAmounts(String value) throws IOException {
        String json =
                """
                {
                  "account": [{"id":10,"t_name":"Precision","t_type":"C","t_close":false}],
                  "unit": [{"id":1,"t_name":"Euro (EUR)","t_symbol":"EUR","t_type":"1","rd_unit_id":0}],
                  "operation": [{"id":1,"rd_account_id":10,"d_date":"2026-09-15","rc_unit_id":1,"t_comment":"Precision deposit"}],
                  "suboperation": [{"id":1,"rd_operation_id":1,"f_value":%s}]
                }
                """
                        .formatted(value);
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "precision.json");
        assertThat(result.getTransactions()).hasSize(1);
        assertThat(result.getTransactions().get(0).getAmount())
                .isEqualByComparingTo("0.123456789012345678");
    }

    @Test
    @DisplayName("Should parse split transactions, transfer groups, and metadata from Skrooge JSON")
    void shouldParseSplitTransactionsTransferGroupsAndMetadata() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                sampleSkroogeJson().getBytes(StandardCharsets.UTF_8)),
                        "my_export.json");

        assertThat(result.getCurrency()).isEqualTo("EUR");
        assertThat(result.getSkroogeMetadata().getInstitutions()).hasSize(1);
        assertThat(result.getSkroogeMetadata().getAccounts()).hasSize(2);
        assertThat(result.getSkroogeMetadata().getCategories())
                .extracting(category -> category.getFullName())
                .containsExactly("Food", "Food:Groceries");

        ImportedTransaction groceries =
                result.getTransactions().stream()
                        .filter(transaction -> !transaction.isTransfer())
                        .findFirst()
                        .orElseThrow();
        assertThat(groceries.getTransactionDate()).isEqualTo(LocalDate.of(2024, 1, 10));
        assertThat(groceries.getAmount()).isEqualByComparingTo(new BigDecimal("-45.00"));
        assertThat(groceries.isSplitTransaction()).isTrue();
        assertThat(groceries.getSplits()).hasSize(2);
        assertThat(groceries.getSplits())
                .extracting(ImportedTransaction.SplitEntry::getAmount)
                .containsExactly(new BigDecimal("30.00"), new BigDecimal("15.00"));

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:999");
        assertThat(transfers)
                .extracting(ImportedTransaction::getToAccountName)
                .contains("Savings", "Checking");

        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Checking"))
                .singleElement()
                .satisfies(
                        account -> {
                            assertThat(account.getOpeningBalance())
                                    .isEqualByComparingTo(new BigDecimal("1000.00"));
                            assertThat(account.getCurrency()).isEqualTo("EUR");
                        });
    }

    @Test
    @DisplayName("Should reject JSON exports missing required Skrooge collections")
    void shouldRejectJsonWithoutRequiredCollections() {
        String invalidJson = "{" + "\"account\": []" + "}";

        assertThatThrownBy(
                        () ->
                                parser.parseFile(
                                        new ByteArrayInputStream(
                                                invalidJson.getBytes(StandardCharsets.UTF_8)),
                                        "invalid.json"))
                .isInstanceOf(IOException.class)
                .hasMessageContaining("missing required collections");
    }

    @Test
    @DisplayName("Should determine transfer direction by f_value sign, not JSON operation order")
    void shouldDetermineTransferDirectionByFValueSign() throws IOException {
        // In this sample, the receiving account's operation (positive f_value) appears FIRST
        // in the JSON. Without the fix, the transfer would be reversed.
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                transferDirectionJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);

        // The first transfer transaction should be the SOURCE (negative amount),
        // which is the Savings account (op id=2, f_value=-200), even though
        // the Checking operation (op id=3, f_value=+200) appears first in JSON.
        ImportedTransaction sourceTransfer = transfers.get(0);
        assertThat(sourceTransfer.getAmount()).isEqualByComparingTo(new BigDecimal("-200.00"));
        assertThat(sourceTransfer.getAccountName()).isEqualTo("Savings");
        assertThat(sourceTransfer.getToAccountName()).isEqualTo("Checking");
    }

    @Test
    @DisplayName("Should recognize French virement categories as transfers")
    void shouldRecognizeFrenchVirementCategoriesAsTransfers() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                virementTransferJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:777");
    }

    @Test
    @DisplayName("Should derive source account balance deltas from Skrooge operation balances")
    void shouldDeriveSourceAccountBalanceDeltasFromOperationBalances() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                operationBalanceDeltaJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        ImportedTransaction fee =
                result.getTransactions().stream()
                        .filter(
                                transaction ->
                                        "skrooge:operation:3"
                                                .equals(transaction.getReferenceNumber()))
                        .findFirst()
                        .orElseThrow();

        assertThat(fee.getAmount()).isEqualByComparingTo(new BigDecimal("-2.99"));
        assertThat(fee.getSourceAccountBalanceDelta())
                .isEqualByComparingTo(new BigDecimal("-1959.50"));
    }

    @Test
    @DisplayName("Should not derive source account balance deltas from valuation balances")
    void shouldNotDeriveSourceAccountBalanceDeltasFromValuationBalances() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                operationBalanceWithoutEnteredDeltaJson()
                                        .getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        ImportedTransaction fee =
                result.getTransactions().stream()
                        .filter(
                                transaction ->
                                        "skrooge:operation:3"
                                                .equals(transaction.getReferenceNumber()))
                        .findFirst()
                        .orElseThrow();

        assertThat(fee.getSourceAccountBalanceDelta()).isNull();
    }

    @Test
    @DisplayName("Should convert investment share quantities to monetary amounts using unit prices")
    void shouldConvertInvestmentQuantitiesToMonetaryAmounts() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                investmentUnitJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        ImportedTransaction investmentTx =
                result.getTransactions().stream()
                        .filter(tx -> !tx.isTransfer())
                        .findFirst()
                        .orElseThrow();
        // 0.01 shares × 50000 EUR/share = 500 EUR
        assertThat(investmentTx.getAmount()).isEqualByComparingTo(new BigDecimal("500.00"));
        assertThat(investmentTx.getCurrency()).isEqualTo("EUR");
    }

    @Test
    @DisplayName("Should value investment units at the historical transaction-date price")
    void shouldValueInvestmentUnitsAtHistoricalPrice() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                historicalInvestmentPriceJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        ImportedTransaction investmentTx =
                result.getTransactions().stream()
                        .filter(tx -> !tx.isTransfer())
                        .findFirst()
                        .orElseThrow();
        // The share was bought on 2024-01-10 when the price was 30000 EUR/share, even though a
        // later 60000 EUR/share price exists. Historical pricing must use the 2024-01-10 price:
        // 0.10 shares × 30000 = 3000 EUR (NOT 0.10 × 60000 = 6000).
        assertThat(investmentTx.getAmount()).isEqualByComparingTo(new BigDecimal("3000.00"));
        assertThat(investmentTx.getCurrency()).isEqualTo("EUR");
    }

    @Test
    @DisplayName("Should keep secondary-currency accounts in their native currency (XOF)")
    void shouldKeepSecondaryCurrencyAccountsNative() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                secondaryCurrencyJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        // The account's operations are in XOF (type "2"), so the account is a native XOF account —
        // OpenFinance supports multi-currency accounts and displays base-currency equivalents.
        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("CFA Account"))
                .singleElement()
                .satisfies(account -> assertThat(account.getCurrency()).isEqualTo("XOF"));

        ImportedTransaction tx =
                result.getTransactions().stream()
                        .filter(t -> !t.isTransfer())
                        .findFirst()
                        .orElseThrow();
        // The XOF amount is kept native (10000 XOF), labelled XOF.
        assertThat(tx.getAmount()).isEqualByComparingTo(new BigDecimal("10000"));
        assertThat(tx.getCurrency()).isEqualTo("XOF");
    }

    @Test
    @DisplayName("Should value type-C currency-pegged (crypto) units at their latest price")
    void shouldValueTypeCUnitsAtLatestPrice() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                typeCCurrencyUnitJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        // The account's native currency is EUR (its opening balance is in EUR); the Tether (type
        // "C") operation is converted into EUR at the latest peg.
        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Stablecoin Account"))
                .singleElement()
                .satisfies(account -> assertThat(account.getCurrency()).isEqualTo("EUR"));

        ImportedTransaction tx =
                result.getTransactions().stream()
                        .filter(t -> !t.isTransfer())
                        .findFirst()
                        .orElseThrow();
        // 100 USDT × 0.90 EUR/USDT = 90.00 EUR.
        assertThat(tx.getAmount()).isEqualByComparingTo(new BigDecimal("90.00"));
        assertThat(tx.getCurrency()).isEqualTo("EUR");
    }

    @Test
    @DisplayName("Should value a chained share→XOF→EUR unit in the account's native currency (XOF)")
    void shouldConvertChainedShareInNativeCurrency() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                chainedUnitJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        // The share unit is priced in XOF (which is itself pegged to EUR), so the account's native
        // currency resolves to XOF.
        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Chained Account"))
                .singleElement()
                .satisfies(account -> assertThat(account.getCurrency()).isEqualTo("XOF"));

        ImportedTransaction tx =
                result.getTransactions().stream()
                        .filter(t -> !t.isTransfer())
                        .findFirst()
                        .orElseThrow();
        // 2 shares × 1000 XOF/share = 2000 XOF; kept native in XOF.
        assertThat(tx.getAmount()).isEqualByComparingTo(new BigDecimal("2000"));
        assertThat(tx.getCurrency()).isEqualTo("XOF");
    }

    @Test
    @DisplayName("Should link share funding across accounts without changing source amounts")
    void shouldClassifyShareFundingAsTransfer() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                crossUnitTransferJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:42");
        assertThat(transfers)
                .extracting(ImportedTransaction::getToAccountSourceId)
                .containsExactly(20L, 10L);
        assertThat(transfers.get(0).getInvestmentQuantity()).isNull();
        assertThat(transfers.get(1).getInvestmentQuantity()).isEqualByComparingTo("0.02");
        assertThat(transfers.get(1).isInvestmentCash()).isFalse();
        assertThat(result.getTransactions())
                .extracting(ImportedTransaction::getAccountName)
                .containsExactly("Checking", "Investment");
        List<BigDecimal> amounts =
                result.getTransactions().stream().map(ImportedTransaction::getAmount).toList();
        assertThat(amounts.get(0)).isEqualByComparingTo(new BigDecimal("-1000.00"));
        assertThat(amounts.get(1)).isEqualByComparingTo(new BigDecimal("1000.00"));
    }

    @Test
    @DisplayName("Should link crypto funding across accounts without turning units into cash")
    void shouldClassifyCryptoFundingAsTransfer() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                objectCryptoPurchaseJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:43");
        assertThat(transfers.get(1).getInvestmentQuantity()).isEqualByComparingTo("0.5");
        assertThat(transfers.get(1).isInvestmentCash()).isFalse();
        assertThat(result.getTransactions())
                .extracting(ImportedTransaction::getAccountName)
                .containsExactly("Checking", "Crypto Wallet");
        List<BigDecimal> amounts =
                result.getTransactions().stream().map(ImportedTransaction::getAmount).toList();
        assertThat(amounts.get(0)).isEqualByComparingTo(new BigDecimal("-1000.00"));
        assertThat(amounts.get(1)).isEqualByComparingTo(new BigDecimal("1000.00"));
    }

    @Test
    @DisplayName("Should link a holding withdrawal by its signs, preserving unequal valuations")
    void shouldClassifyHoldingWithdrawalAsTransfer() throws IOException {
        String json =
                crossUnitTransferJson()
                        .replace("\"-1000.00\"", "\"1050.00\"")
                        .replace("\"0.02\"", "\"-0.02\"")
                        .replace("Transfer", "Unrelated category");
        List<ImportedTransaction> transfers =
                parser.parseFile(
                                new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                                "withdrawal.json")
                        .getTransactions();

        assertThat(transfers).hasSize(2).allMatch(ImportedTransaction::isTransfer);
        assertThat(transfers)
                .extracting(ImportedTransaction::getAccountName)
                .containsExactly("Investment", "Checking");
        assertThat(transfers.get(0).getAmount()).isEqualByComparingTo("-1000");
        assertThat(transfers.get(0).getInvestmentQuantity()).isEqualByComparingTo("-0.02");
        assertThat(transfers.get(1).getAmount()).isEqualByComparingTo("1050");
        assertThat(transfers.get(1).getInvestmentQuantity()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"same-account", "same-direction", "unlinked", "unknown-unit", "split"})
    @DisplayName("Should keep ambiguous holding groups as independent source operations")
    void shouldNotInferHoldingTransfersFromAmountsOrCategory(String scenario) throws IOException {
        String json = crossUnitTransferJson();
        json =
                switch (scenario) {
                    case "same-account" -> json.replace(
                            "\"rd_account_id\": 20", "\"rd_account_id\": 10");
                    case "same-direction" -> json.replace("\"-1000.00\"", "\"1000.00\"");
                    case "unlinked" -> json.replace("\"i_group_id\": 42", "\"i_group_id\": 0");
                    case "unknown-unit" -> json.replace("\"t_type\": \"S\"", "\"t_type\": \"?\"");
                    case "split" -> json.replace(
                            "{ \"id\": 11,",
                            "{ \"id\": 12, \"rd_operation_id\": 1, \"f_value\": \"-10\" }, { \"id\": 11,");
                    default -> throw new IllegalArgumentException(scenario);
                };

        assertThat(
                        parser.parseFile(
                                        new ByteArrayInputStream(
                                                json.getBytes(StandardCharsets.UTF_8)),
                                        "ambiguous.json")
                                .getTransactions())
                .hasSize(2)
                .noneMatch(ImportedTransaction::isTransfer);
    }

    @Test
    @DisplayName("A zero opening still defines the account currency, including fiat O units")
    void shouldUseZeroSyntheticBalanceUnitForAccountCurrency() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                zeroSyntheticCurrencyJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Polymarket"))
                .singleElement()
                .satisfies(
                        account -> {
                            assertThat(account.getCurrency()).isEqualTo("USD");
                            assertThat(account.getOpeningBalance()).isZero();
                            assertThat(account.getOpeningDate())
                                    .isEqualTo(LocalDate.of(2026, 6, 24));
                        });
        assertThat(result.getTransactions())
                .singleElement()
                .satisfies(
                        transaction -> {
                            assertThat(transaction.getCurrency()).isEqualTo("USD");
                            assertThat(transaction.getAmount())
                                    .isEqualByComparingTo(
                                            new BigDecimal("1072.91")
                                                    .divide(
                                                            new BigDecimal("0.875274"),
                                                            18,
                                                            java.math.RoundingMode.HALF_UP));
                            assertThat(transaction.getOriginalAmount())
                                    .isEqualByComparingTo("1072.91");
                            assertThat(transaction.getOriginalCurrency()).isEqualTo("EUR");
                            assertThat(transaction.getInvestmentQuantity()).isNull();
                        });
    }

    @Test
    @DisplayName("Native USD receipts keep their exact values alongside converted EUR receipts")
    void shouldPreserveNativeAmountsInMixedCurrencyAccount() throws IOException {
        ObjectMapper mapper = new ObjectMapper();
        ObjectNode root = (ObjectNode) mapper.readTree(zeroSyntheticCurrencyJson());
        ArrayNode operations = (ArrayNode) root.get("operation");
        ArrayNode parts = (ArrayNode) root.get("suboperation");
        String[] amounts = {"20", "180", "481.36", "439.36", "16.170000000000000001"};
        operations.remove(1);
        parts.remove(1);
        for (int i = 0; i < amounts.length; i++) {
            operations
                    .addObject()
                    .put("id", i + 2)
                    .put("rd_account_id", 10)
                    .put("rc_unit_id", i < 3 ? 1 : 2)
                    .put("t_mode", "Deposit")
                    .put("d_date", "2026-06-24");
            parts.addObject()
                    .put("id", i + 2)
                    .put("rd_operation_id", i + 2)
                    .put("f_value", amounts[i]);
        }
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(mapper.writeValueAsBytes(root)), "mixed.json");
        assertThat(result.getTransactions())
                .hasSize(5)
                .allSatisfy(
                        transaction -> {
                            assertThat(transaction.getCurrency()).isEqualTo("USD");
                            assertThat(transaction.getInvestmentQuantity()).isNull();
                        });
        for (int i = 0; i < amounts.length; i++) {
            ImportedTransaction transaction = result.getTransactions().get(i);
            if (i < 3) {
                assertThat(transaction.getAmount())
                        .isEqualByComparingTo(
                                new BigDecimal(amounts[i])
                                        .divide(
                                                new BigDecimal("0.875274"),
                                                18,
                                                java.math.RoundingMode.HALF_UP));
                assertThat(transaction.getOriginalAmount()).isEqualByComparingTo(amounts[i]);
                assertThat(transaction.getOriginalCurrency()).isEqualTo("EUR");
            } else {
                assertThat(transaction.getAmount()).isEqualByComparingTo(amounts[i]);
                assertThat(transaction.getOriginalAmount()).isNull();
                assertThat(transaction.getOriginalCurrency()).isNull();
            }
        }
    }

    @Test
    @DisplayName("Should include accounts whose only operation is a synthetic balance entry")
    void shouldIncludeAccountsWithOnlySyntheticBalance() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                syntheticOnlyAccountJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getSkroogeMetadata().getAccounts())
                .extracting(SkroogeImportMetadata.SkroogeAccount::getName)
                .contains("Loan Account");
    }

    @Test
    @DisplayName("Should resolve share/crypto unit currency to parent unit currency")
    void shouldResolveShareUnitCurrencyToParentCurrency() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                investmentUnitJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        // The share unit has parent=EUR, so the account currency should be EUR
        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Investment Account"))
                .singleElement()
                .satisfies(account -> assertThat(account.getCurrency()).isEqualTo("EUR"));
    }

    @Test
    @DisplayName("Should map Skrooge D (Deposit) and L (Loan) account types")
    void shouldMapDepositAndLoanAccountTypes() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                accountTypeMappingJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Deposit Account"))
                .singleElement()
                .satisfies(
                        account ->
                                assertThat(account.getAccountType())
                                        .isEqualTo(AccountType.SAVINGS));
    }

    @Test
    @DisplayName("Should map Skrooge asset account type to investment")
    void shouldMapAssetAccountTypeToInvestment() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                investmentUnitJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getSkroogeMetadata().getAccounts())
                .filteredOn(account -> account.getName().equals("Investment Account"))
                .singleElement()
                .satisfies(
                        account ->
                                assertThat(account.getAccountType())
                                        .isEqualTo(AccountType.INVESTMENT));
    }

    @Test
    @DisplayName("Should use fallback institution name when bank name is blank")
    void shouldUseFallbackInstitutionNameWhenBlank() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                blankInstitutionJson().getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getSkroogeMetadata().getInstitutions())
                .filteredOn(institution -> institution.getSourceId().equals(6L))
                .singleElement()
                .satisfies(
                        institution ->
                                assertThat(institution.getName()).isEqualTo("Institution 6"));
    }

    @Test
    @DisplayName("Should recognize German Überweisung categories as transfers")
    void shouldRecognizeGermanUeberweisungCategoriesAsTransfers() throws IOException {
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Girokonto", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Sparkonto", "t_type": "S", "t_number": "SAV", "t_close": false }
                  ],
                  "category": [{ "id": 200, "rd_category_id": 0, "t_name": "Überweisungen", "t_fullname": "Überweisungen" }],
                  "payee": [{ "id": 1, "t_name": "Transfer Desk" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-12", "i_group_id": 555, "r_payee_id": 1, "t_mode": "Überweisung", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 20, "d_date": "2024-01-12", "i_group_id": 555, "r_payee_id": 1, "t_mode": "Überweisung", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 200, "f_value": "-200.00" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 200, "f_value": "200.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:555");
    }

    @Test
    @DisplayName("Should detect an uncategorized cross-account balanced group as a transfer")
    void shouldDetectUncategorizedCrossAccountBalancedGroupAsTransfer() throws IOException {
        // A transfer between two DIFFERENT accounts, same currency, amounts cancelling to zero,
        // but with NO category at all (r_category_id = 0). Skrooge does not force a category on a
        // transfer, so structure alone must classify it — the transfer-category keyword is only a
        // soft signal now.
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Savings", "t_type": "S", "t_number": "SAV", "t_close": false }
                  ],
                  "category": [],
                  "payee": [{ "id": 1, "t_name": "Self" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-03-01", "i_group_id": 888, "r_payee_id": 1, "t_mode": "Move", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 20, "d_date": "2024-03-01", "i_group_id": 888, "r_payee_id": 1, "t_mode": "Move", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 0, "f_value": "-150.00" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 0, "f_value": "150.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:888");

        ImportedTransaction source =
                transfers.stream()
                        .filter(transfer -> transfer.getAmount().signum() < 0)
                        .findFirst()
                        .orElseThrow();
        assertThat(source.getAccountName()).isEqualTo("Checking");
        assertThat(source.getToAccountName()).isEqualTo("Savings");
    }

    @Test
    @DisplayName(
            "Should detect a cross-account transfer whose category matches no transfer keyword")
    void shouldDetectTransferWithNonKeywordCategoryName() throws IOException {
        // The category "Between accounts" is a valid transfer label but contains none of the
        // TRANSFER_CATEGORY_KEYWORDS. A balanced cross-account group must still be a transfer.
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Savings", "t_type": "S", "t_number": "SAV", "t_close": false }
                  ],
                  "category": [{ "id": 300, "rd_category_id": 0, "t_name": "Between accounts", "t_fullname": "Between accounts" }],
                  "payee": [{ "id": 1, "t_name": "Self" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-03-01", "i_group_id": 889, "r_payee_id": 1, "t_mode": "Move", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 20, "d_date": "2024-03-01", "i_group_id": 889, "r_payee_id": 1, "t_mode": "Move", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 300, "f_value": "-75.00" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 300, "f_value": "75.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).hasSize(2);
        assertThat(transfers)
                .extracting(ImportedTransaction::getTransferGroupKey)
                .containsOnly("skrooge:transfer-group:889");
    }

    @Test
    @DisplayName(
            "Should not treat a same-account balanced group without a transfer category as a transfer")
    void shouldNotTreatSameAccountBalancedGroupAsTransfer() throws IOException {
        // Two operations in the SAME account that net to zero but carry no transfer category (e.g.
        // a correction pair). Without the cross-account movement signature or a transfer keyword
        // these must remain standard operations, guarding against over-detection.
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Adjustment", "t_fullname": "Adjustment" }],
                  "payee": [{ "id": 1, "t_name": "Bank" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-03-01", "i_group_id": 890, "r_payee_id": 1, "t_mode": "Adj", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 10, "d_date": "2024-03-01", "i_group_id": 890, "r_payee_id": 1, "t_mode": "Adj", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-40.00" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 100, "f_value": "40.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        List<ImportedTransaction> transfers =
                result.getTransactions().stream().filter(ImportedTransaction::isTransfer).toList();
        assertThat(transfers).isEmpty();
        assertThat(result.getTransactions()).hasSize(2);
    }

    @Test
    @DisplayName("Preserve the statement payee and keep the former merchant available to rules")
    void shouldKeepStatementPayeeSeparateFromComment() throws IOException {
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Media", "t_fullname": "Media" }],
                  "payee": [{ "id": 1, "t_name": "DIRECT DEBIT" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "DD", "t_status": "Y", "t_comment": "NETFLIX SUBSCRIPTION", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-15.99" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getTransactions()).hasSize(1);
        ImportedTransaction tx = result.getTransactions().get(0);
        assertThat(tx.getPayee()).isEqualTo("DIRECT DEBIT");
        assertThat(tx.getMemo()).isEqualTo("NETFLIX SUBSCRIPTION");
        assertThat(tx.getLegacyRuleText().payee()).isEqualTo("NETFLIX SUBSCRIPTION");
        assertThat(tx.getOriginalPayee()).isEqualTo("DIRECT DEBIT");
    }

    @Test
    @DisplayName("Should classify English income category names as INCOME")
    void shouldClassifyEnglishIncomeCategoryNames() throws IOException {
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false }
                  ],
                  "category": [
                    { "id": 100, "rd_category_id": 0, "t_name": "Salary", "t_fullname": "Salary" },
                    { "id": 101, "rd_category_id": 0, "t_name": "Interest income", "t_fullname": "Interest income" }
                  ],
                  "payee": [{ "id": 1, "t_name": "Employer" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [],
                  "suboperation": [],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        // Categories with no operations at all (zero totals) fall back to name-based inference;
        // reference them via a synthetic-balance operation so the account/category are included.
        String jsonWithRef =
                json.replace(
                                "\"operation\": []",
                                """
                        "operation": [
                          { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                          { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "T", "t_status": "Y", "rc_unit_id": 1 }
                        ]""")
                        .replace(
                                "\"suboperation\": []",
                                """
                                "suboperation": [
                                  { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "0" },
                                  { "id": 21, "rd_operation_id": 2, "r_category_id": 101, "f_value": "0" }
                                ]""");

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(jsonWithRef.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        assertThat(result.getSkroogeMetadata().getCategories())
                .filteredOn(category -> category.getName().equals("Interest income"))
                .singleElement()
                .satisfies(
                        category -> assertThat(category.getFullName()).contains("Interest income"));
    }

    @Test
    @DisplayName("Should fall back to the file's primary unit currency instead of USD")
    void shouldFallbackToFilePrimaryCurrency() throws IOException {
        String json =
                """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Misc", "t_fullname": "Misc" }],
                  "payee": [{ "id": 1, "t_name": "Store" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 2, "t_name": "Unresolvable unit", "t_symbol": "", "t_internet_code": "", "t_type": "O", "rd_unit_id": 0 }
                  ],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "T", "t_status": "Y", "rc_unit_id": 2 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-10.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 2, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;

        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)),
                        "test.json");

        // The operation unit resolves to no currency; the account must fall back to the
        // file's primary (type "1") currency — EUR — not a hardcoded USD.
        assertThat(result.getSkroogeMetadata().getAccounts())
                .singleElement()
                .satisfies(account -> assertThat(account.getCurrency()).isEqualTo("EUR"));
        assertThat(result.getCurrency()).isEqualTo("EUR");
    }

    @Test
    @DisplayName("Should use the real file name on transfer transactions")
    void shouldUseRealFileNameOnTransferTransactions() throws IOException {
        SkroogeImportParseResult result =
                parser.parseFile(
                        new ByteArrayInputStream(
                                virementTransferJson().getBytes(StandardCharsets.UTF_8)),
                        "real-export.json");

        assertThat(result.getTransactions())
                .allMatch(tx -> "real-export.json".equals(tx.getSourceFileName()));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {"ambiguous", "bothSplit", "differentDate", "wrongAmount", "sameAccount"})
    void doesNotInferAnUnprovenTransferFromTheStatementTotal(String conflict) throws IOException {
        var json = new ObjectMapper();
        var file = (ObjectNode) json.readTree(sampleSkroogeJson());
        var lines = file.withArray("suboperation");
        var fee =
                lines.addObject()
                        .put("id", 22)
                        .put("rd_operation_id", 2)
                        .put("r_category_id", 101)
                        .put("f_value", "-10.00");
        var other = (ObjectNode) file.withArray("operation").get(2);
        switch (conflict) {
            case "ambiguous" -> fee.put("r_category_id", 0);
            case "bothSplit" -> lines.addObject()
                    .put("id", 32)
                    .put("rd_operation_id", 3)
                    .put("r_category_id", 101)
                    .put("f_value", "10.00");
            case "differentDate" -> other.put("d_date", "2024-01-13");
            case "wrongAmount" -> ((ObjectNode) lines.get(3)).put("f_value", "210.00");
            case "sameAccount" -> other.put("rd_account_id", 10);
            default -> throw new AssertionError(conflict);
        }
        var result =
                parser.parseFile(
                        new ByteArrayInputStream(json.writeValueAsBytes(file)), "ambiguous.json");
        assertThat(result.getTransactions()).hasSize(3).noneMatch(ImportedTransaction::isTransfer);
        assertThat(result.getTransactions().stream().flatMap(row -> row.getSplits().stream()))
                .noneMatch(ImportedTransaction.SplitEntry::isTransferLine);
    }

    private String sampleSkroogeJson() {
        return """
                {
                  "bank": [
                    { "id": 1, "t_name": "Demo Bank", "t_icon": "bank-logo" }
                  ],
                  "account": [
                    {
                      "id": 10,
                      "rd_bank_id": 1,
                      "t_name": "Checking",
                      "t_type": "C",
                      "t_comment": "Main account",
                      "t_number": "CHK-001",
                      "t_close": false
                    },
                    {
                      "id": 20,
                      "rd_bank_id": 1,
                      "t_name": "Savings",
                      "t_type": "S",
                      "t_comment": "Savings account",
                      "t_number": "SAV-001",
                      "t_close": false
                    }
                  ],
                  "category": [
                    { "id": 100, "rd_category_id": 0, "t_name": "Food", "t_fullname": "Food" },
                    { "id": 101, "rd_category_id": 100, "t_name": "Groceries", "t_fullname": "Food:Groceries" },
                    { "id": 200, "rd_category_id": 0, "t_name": "Transfer", "t_fullname": "Transfer" }
                  ],
                  "payee": [
                    { "id": 1, "t_name": "Local Market" },
                    { "id": 2, "t_name": "Transfer Desk" }
                  ],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "EUR" }
                  ],
                  "operation": [
                    {
                      "id": 1,
                      "rd_account_id": 10,
                      "d_date": "2024-01-10",
                      "i_group_id": 0,
                      "r_payee_id": 1,
                      "t_comment": "Weekly groceries",
                      "t_mode": "CARD",
                      "t_status": "Y",
                      "rc_unit_id": 1
                    },
                    {
                      "id": 2,
                      "rd_account_id": 10,
                      "d_date": "2024-01-12",
                      "i_group_id": 999,
                      "r_payee_id": 2,
                      "t_comment": "Move to savings",
                      "t_mode": "TRANSFER",
                      "t_status": "Y",
                      "rc_unit_id": 1
                    },
                    {
                      "id": 3,
                      "rd_account_id": 20,
                      "d_date": "2024-01-12",
                      "i_group_id": 999,
                      "r_payee_id": 2,
                      "t_comment": "Move from checking",
                      "t_mode": "TRANSFER",
                      "t_status": "Y",
                      "rc_unit_id": 1
                    },
                    {
                      "id": 4,
                      "rd_account_id": 10,
                      "d_date": "0000-00-00",
                      "i_group_id": 0,
                      "r_payee_id": 0,
                      "t_comment": "",
                      "t_mode": "",
                      "t_status": "",
                      "rc_unit_id": 1
                    }
                  ],
                  "suboperation": [
                    {
                      "id": 11,
                      "rd_operation_id": 1,
                      "r_category_id": 101,
                      "f_value": "-30.00",
                      "t_comment": "Fruit"
                    },
                    {
                      "id": 12,
                      "rd_operation_id": 1,
                      "r_category_id": 101,
                      "f_value": "-15.00",
                      "t_comment": "Bread"
                    },
                    {
                      "id": 21,
                      "rd_operation_id": 2,
                      "r_category_id": 200,
                      "f_value": "-200.00",
                      "t_comment": ""
                    },
                    {
                      "id": 31,
                      "rd_operation_id": 3,
                      "r_category_id": 200,
                      "f_value": "200.00",
                      "t_comment": ""
                    },
                    {
                      "id": 41,
                      "rd_operation_id": 4,
                      "r_category_id": 0,
                      "f_value": "1000.00",
                      "t_comment": ""
                    }
                  ]
                }
                """;
    }

    /** Transfer where the receiving account's operation appears FIRST in JSON. */
    private String transferDirectionJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Savings", "t_type": "S", "t_number": "SAV", "t_close": false }
                  ],
                  "category": [{ "id": 200, "rd_category_id": 0, "t_name": "Transfer", "t_fullname": "Transfer" }],
                  "payee": [{ "id": 1, "t_name": "Transfer Desk" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 10, "d_date": "2024-01-12", "i_group_id": 999, "r_payee_id": 1, "t_mode": "TRANSFER", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 20, "d_date": "2024-01-12", "i_group_id": 999, "r_payee_id": 1, "t_mode": "TRANSFER", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 41, "rd_operation_id": 1, "r_category_id": 0, "f_value": "500.00" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 200, "f_value": "200.00" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 200, "f_value": "-200.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;
    }

    /** Same-currency transfer using Skrooge's French virement category naming. */
    private String virementTransferJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Savings", "t_type": "S", "t_number": "SAV", "t_close": false }
                  ],
                  "category": [{ "id": 200, "rd_category_id": 0, "t_name": "Virements émis", "t_fullname": "Virements émis" }],
                  "payee": [{ "id": 1, "t_name": "Transfer Desk" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-12", "i_group_id": 777, "r_payee_id": 1, "t_mode": "Virement", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 20, "d_date": "2024-01-12", "i_group_id": 777, "r_payee_id": 1, "t_mode": "Virement", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 200, "f_value": "-200.00" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 200, "f_value": "200.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;
    }

    /** Operation balances expose Skrooge's source balance deltas for fallback imports. */
    private String operationBalanceDeltaJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "FCFA Savings", "t_type": "S", "t_number": "SAV", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Fees", "t_fullname": "Fees" }],
                  "payee": [{ "id": 1, "t_name": "Bank" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 4, "t_name": "Franc CFA de l'Afrique de l'Ouest (XOF)", "t_symbol": "CFA", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 4 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-01", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Virement", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 3, "rd_account_id": 10, "d_date": "2024-01-02", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Débit", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "4950.00" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "155.44" },
                    { "id": 31, "rd_operation_id": 3, "r_category_id": 100, "f_value": "-2.99" }
                  ],
                  "operationbalance": [
                    { "r_operation_id": 1, "f_balance": 7.54623040545, "f_balance_entered": 4950.00 },
                    { "r_operation_id": 2, "f_balance": 162.98623040545, "f_balance_entered": 5105.44 },
                    { "r_operation_id": 3, "f_balance": 159.99623040545, "f_balance_entered": 3145.94 }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;
    }

    private String operationBalanceWithoutEnteredDeltaJson() {
        return operationBalanceDeltaJson()
                .replace(", \"f_balance_entered\": 4950.00", "")
                .replace(", \"f_balance_entered\": 5105.44", "")
                .replace(", \"f_balance_entered\": 3145.94", "");
    }

    /** Investment share priced at two dates; the buy predates the later (higher) price. */
    private String historicalInvestmentPriceJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Investment Account", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Investment", "t_fullname": "Investment" }],
                  "payee": [{ "id": 1, "t_name": "Broker" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 5, "t_name": "Test Share", "t_symbol": "TST", "t_internet_code": "", "t_type": "S", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 5 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "0.10" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 5, "d_date": "2024-01-01", "f_quantity": 30000 },
                    { "id": 3, "rd_unit_id": 5, "d_date": "2024-06-01", "f_quantity": 60000 }
                  ]
                }
                """;
    }

    /** Account holding secondary-currency (type "2") XOF operations in an EUR-primary document. */
    private String secondaryCurrencyJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "CFA Account", "t_type": "C", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Income", "t_fullname": "Income" }],
                  "payee": [{ "id": 1, "t_name": "Employer" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 4, "t_name": "Franc CFA (XOF)", "t_symbol": "CFA", "t_internet_code": "XOF/EUR", "t_type": "2", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-06-15", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Deposit", "t_status": "Y", "rc_unit_id": 4 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "10000" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 4, "d_date": "2024-06-01", "f_quantity": 0.0015 }
                  ]
                }
                """;
    }

    /** Account with a type "C" currency-pegged (stablecoin) unit priced in EUR. */
    private String typeCCurrencyUnitJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Stablecoin Account", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Investment", "t_fullname": "Investment" }],
                  "payee": [{ "id": 1, "t_name": "Exchange" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 6, "t_name": "Tether", "t_symbol": "USDT", "t_internet_code": "USDT-EUR", "t_type": "C", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-06-15", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 6 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "10" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "100" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 6, "d_date": "2024-06-01", "f_quantity": 0.90 }
                  ]
                }
                """;
    }

    /** Share unit priced in a foreign currency (XOF) which is itself priced in EUR (chained). */
    private String chainedUnitJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Chained Account", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Investment", "t_fullname": "Investment" }],
                  "payee": [{ "id": 1, "t_name": "Broker" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 4, "t_name": "Franc CFA (XOF)", "t_symbol": "CFA", "t_internet_code": "XOF/EUR", "t_type": "2", "rd_unit_id": 1 },
                    { "id": 12, "t_name": "Local Fund", "t_symbol": "LF", "t_internet_code": "", "t_type": "S", "rd_unit_id": 4 }
                  ],
                  "operation": [
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-06-15", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 12 }
                  ],
                  "suboperation": [
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "2" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 4, "d_date": "2024-06-01", "f_quantity": 0.0015 },
                    { "id": 3, "rd_unit_id": 12, "d_date": "2024-06-01", "f_quantity": 1000 }
                  ]
                }
                """;
    }

    /** Investment operation with a share unit (type S) and unitvalue price. */
    private String investmentUnitJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Investment Account", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Investment", "t_fullname": "Investment" }],
                  "payee": [{ "id": 1, "t_name": "Broker" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 5, "t_name": "Test Share", "t_symbol": "TST", "t_internet_code": "", "t_type": "S", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-06-15", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 5 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "0" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "0.01" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 5, "d_date": "2024-06-01", "f_quantity": 50000 }
                  ]
                }
                """;
    }

    /** Cross-unit transfer: EUR account sends EUR, share account receives shares. */
    private String crossUnitTransferJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Investment", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 200, "rd_category_id": 0, "t_name": "Transfer", "t_fullname": "Transfer" }],
                  "payee": [{ "id": 1, "t_name": "Broker" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 5, "t_name": "Test Share", "t_symbol": "TST", "t_internet_code": "", "t_type": "S", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "2024-06-15", "i_group_id": 42, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 20, "d_date": "2024-06-15", "i_group_id": 42, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 5 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 200, "f_value": "-1000.00" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 200, "f_value": "0.02" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 5, "d_date": "2024-06-01", "f_quantity": 50000 }
                  ]
                }
                """;
    }

    /** Cross-unit purchase: EUR account sends EUR, crypto account receives object units. */
    private String objectCryptoPurchaseJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Checking", "t_type": "C", "t_number": "CHK", "t_close": false },
                    { "id": 20, "rd_bank_id": 1, "t_name": "Crypto Wallet", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 200, "rd_category_id": 0, "t_name": "Transfer", "t_fullname": "Transfer" }],
                  "payee": [{ "id": 1, "t_name": "Broker" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 5, "t_name": "Solana", "t_symbol": "SOL", "t_internet_code": "SOL/EUR", "t_type": "O", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "2024-06-15", "i_group_id": 43, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 20, "d_date": "2024-06-15", "i_group_id": 43, "r_payee_id": 1, "t_mode": "Buy", "t_status": "Y", "rc_unit_id": 5 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 200, "f_value": "-1000.00" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 200, "f_value": "0.5" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 5, "d_date": "2024-06-01", "f_quantity": 2000 }
                  ]
                }
                """;
    }

    /** Account with zero USD synthetic balance and real EUR activity. */
    private String zeroSyntheticCurrencyJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Broker" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Polymarket", "t_type": "I", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Investment", "t_fullname": "Investment" }],
                  "payee": [{ "id": 1, "t_name": "Broker" }],
                  "unit": [
                    { "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 },
                    { "id": 2, "t_name": "Dollar américain (USD)", "t_symbol": "$", "t_internet_code": "USD/EUR", "t_type": "O", "rd_unit_id": 1 }
                  ],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 2 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2026-06-24", "i_group_id": 0, "r_payee_id": 1, "t_mode": "Deposit", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "0" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "1072.91" }
                  ],
                  "unitvalue": [
                    { "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 },
                    { "id": 2, "rd_unit_id": 2, "d_date": "2026-06-24", "f_quantity": 0.875274 }
                  ]
                }
                """;
    }

    /** Account whose only operation is a synthetic balance (date 0000-00-00). */
    private String syntheticOnlyAccountJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Loan Account", "t_type": "A", "t_number": "", "t_close": false }
                  ],
                  "category": [],
                  "payee": [],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "744.95" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;
    }

    /** Account with type D (Deposit) to verify type mapping. */
    private String accountTypeMappingJson() {
        return """
                {
                  "bank": [{ "id": 1, "t_name": "Demo Bank" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 1, "t_name": "Deposit Account", "t_type": "D", "t_number": "DEP", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Food", "t_fullname": "Food" }],
                  "payee": [{ "id": 1, "t_name": "Store" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "CARD", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "0" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-10.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;
    }

    /** Institution with blank name to verify fallback name. */
    private String blankInstitutionJson() {
        return """
                {
                  "bank": [{ "id": 6, "t_name": "" }],
                  "account": [
                    { "id": 10, "rd_bank_id": 6, "t_name": "Wallet", "t_type": "W", "t_number": "", "t_close": false }
                  ],
                  "category": [{ "id": 100, "rd_category_id": 0, "t_name": "Food", "t_fullname": "Food" }],
                  "payee": [{ "id": 1, "t_name": "Store" }],
                  "unit": [{ "id": 1, "t_name": "Euro (EUR)", "t_symbol": "€", "t_internet_code": "", "t_type": "1", "rd_unit_id": 0 }],
                  "operation": [
                    { "id": 1, "rd_account_id": 10, "d_date": "0000-00-00", "i_group_id": 0, "r_payee_id": 0, "t_mode": "", "t_status": "", "rc_unit_id": 1 },
                    { "id": 2, "rd_account_id": 10, "d_date": "2024-01-10", "i_group_id": 0, "r_payee_id": 1, "t_mode": "CARD", "t_status": "Y", "rc_unit_id": 1 }
                  ],
                  "suboperation": [
                    { "id": 11, "rd_operation_id": 1, "r_category_id": 0, "f_value": "0" },
                    { "id": 21, "rd_operation_id": 2, "r_category_id": 100, "f_value": "-10.00" }
                  ],
                  "unitvalue": [{ "id": 1, "rd_unit_id": 1, "d_date": "1999-01-01", "f_quantity": 1 }]
                }
                """;
    }
}
