package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Persistence and accounting regressions complementing the real browser purchase/edit flows. */
class FinanceCorrectionsIntegrationTest extends AuditApiTestSupport {
    private Map<String, Object> mortgage(String currency, String principal, String balance) {
        return data(
                "name",
                "Correction mortgage",
                "type",
                "MORTGAGE",
                "principal",
                principal,
                "currentBalance",
                balance,
                "currency",
                currency,
                "startDate",
                START.toString(),
                "interestRate",
                0);
    }

    private Map<String, Object> propertyData() {
        return data(
                "name",
                "Correction home",
                "address",
                "Synthetic correction address",
                "propertyType",
                "RESIDENTIAL",
                "purchasePrice",
                "100000",
                "currentValue",
                "100000",
                "purchaseDate",
                START.toString(),
                "currency",
                "EUR",
                "isActive",
                true);
    }

    private Map<String, Object> purchase(long cash) {
        return data(
                "operationId",
                UUID.randomUUID().toString(),
                "property",
                propertyData(),
                "newMortgage",
                mortgage("EUR", "80000", "0"),
                "loanAmount",
                "80000",
                "downPayment",
                "20000",
                "route",
                "ACCOUNT",
                "accountId",
                cash,
                "paymentDescription",
                "Correction purchase");
    }

    @Test
    void aCommittedPurchaseCanBeRetriedWithoutRepeatingAnyMovement() throws Exception {
        long cash = account(owner);
        Map<String, Object> request = purchase(cash);
        JsonNode first = json("POST", "/real-estate/purchase", request, owner, 201);
        JsonNode retry = json("POST", "/real-estate/purchase", request, owner, 201);
        assertThat(retry).isEqualTo(first);
        money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", "-19000");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT COUNT(*) FROM real_estate_properties WHERE user_id = ?",
                                Integer.class,
                                owner.id()))
                .isEqualTo(1);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT COUNT(*) FROM liabilities WHERE user_id = ?",
                                Integer.class,
                                owner.id()))
                .isEqualTo(1);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT COUNT(*) FROM transactions WHERE user_id = ?",
                                Integer.class,
                                owner.id()))
                .isEqualTo(2);
        request.put("paymentDescription", "Different purchase");
        json("POST", "/real-estate/purchase", request, owner, 400);
        money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", "-19000");
    }

    @Test
    void aFailedDrawRollsBackThePropertyAndLeavesNoRetryReceipt() throws Exception {
        long cash = account(owner);
        Map<String, Object> loan = mortgage("EUR", "80000", "0");
        loan.put("startDate", LocalDate.now().toString());
        long loanId = json("POST", "/liabilities", loan, owner, 201).path("id").asLong();
        Map<String, Object> request = purchase(cash);
        request.remove("newMortgage");
        request.put("existingMortgageId", loanId);
        json("POST", "/real-estate/purchase", request, owner, 400);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT COUNT(*) FROM real_estate_properties WHERE user_id = ?",
                                Integer.class,
                                owner.id()))
                .isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT COUNT(*) FROM property_purchase_receipts WHERE user_id = ?",
                                Integer.class,
                                owner.id()))
                .isZero();
        money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", "1000");
    }

    @Test
    void linkedMortgageDeletionUnlinksActiveAndInactivePropertiesAndUndoRestoresTheLink()
            throws Exception {
        for (boolean active : new boolean[] {true, false}) {
            long mortgage =
                    json("POST", "/liabilities", mortgage("EUR", "80000", "80000"), owner, 201)
                            .path("id")
                            .asLong();
            Map<String, Object> property = propertyData();
            property.put("mortgageId", mortgage);
            property.put("isActive", active);
            long propertyId =
                    json("POST", "/real-estate", property, owner, 201).path("id").asLong();
            json("DELETE", "/liabilities/" + mortgage, null, owner, 204);
            assertThat(
                            json("GET", "/real-estate/" + propertyId, null, owner, 200)
                                    .path("mortgageId")
                                    .isNull())
                    .isTrue();
            long action =
                    jdbc.queryForObject(
                            "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                            Long.class,
                            owner.id());
            json("POST", "/history/" + action + "/undo", null, owner, 200);
            assertThat(
                            json("GET", "/real-estate/" + propertyId, null, owner, 200)
                                    .path("mortgageId")
                                    .asLong())
                    .isEqualTo(mortgage);
        }
    }

    @Test
    void inactivePropertyRetainsItsEarlierValueAndReactivationIsDated() throws Exception {
        Map<String, Object> property = propertyData();
        long id = json("POST", "/real-estate", property, owner, 201).path("id").asLong();
        money(history(START, START).get(0), "netWorth", "100000");
        property.put("currentValue", "120000");
        property.put("isActive", false);
        json("PUT", "/real-estate/" + id, property, owner, 200);
        money(history(START, START).get(0), "netWorth", "100000");
        money(history(LocalDate.now(), LocalDate.now()).get(0), "netWorth", "0");
        property.put("isActive", true);
        json("PUT", "/real-estate/" + id, property, owner, 200);
        money(history(START, START).get(0), "netWorth", "100000");
        money(history(LocalDate.now(), LocalDate.now()).get(0), "netWorth", "120000");
        json("DELETE", "/real-estate/" + id, null, owner, 204);
        assertThat(history(START, START)).isEmpty();
    }

    @Test
    void deletingAMistakenPropertyCorrectsSavedYearsAndFreshCalculations() throws Exception {
        int year = org.openfinance.util.ReportingClock.today().getYear();
        LocalDate opening = LocalDate.of(year - 2, 12, 25);
        json(
                "POST",
                "/accounts",
                data(
                        "name",
                        "Cash",
                        "type",
                        "CHECKING",
                        "currency",
                        "EUR",
                        "initialBalance",
                        1000,
                        "openingDate",
                        opening.minusDays(1)),
                owner,
                201);
        Map<String, Object> input = propertyData();
        input.put("purchaseDate", opening.toString());
        JsonNode home = json("POST", "/real-estate", input, owner, 201);
        String path = "/real-estate/" + home.path("id").asLong();
        String mirror = "/assets/" + home.path("assetId").asLong();
        String dates =
                "/dashboard/networth-history?startDate="
                        + opening
                        + "&endDate="
                        + opening.plusYears(1);
        money(json("GET", dates, null, owner, 200).get(0), "netWorth", "101000");
        JsonNode cached = json("GET", "/dashboard/yearly-balance", null, owner, 200);
        money(cached.path("netWorth").get(0), "amount", "101000");
        json("DELETE", path, null, owner, 204);
        JsonNode corrected = json("GET", dates, null, owner, 200);
        assertThat(corrected).isNotEmpty();
        for (JsonNode point : corrected) money(point, "netWorth", "1000");
        JsonNode years =
                json("GET", "/dashboard/yearly-balance", null, owner, 200).path("netWorth");
        assertThat(years).hasSize(3);
        for (JsonNode yearTotal : years) money(yearTotal, "amount", "1000");
        money(history(opening, opening).get(0), "netWorth", "1000");
        json("GET", path, null, owner, 404);
        json("GET", mirror, null, owner, 404);
    }

    @Test
    void propertyArchiveKeepsOwnershipUntilItsEffectiveDateAndCanBeDeletedLater() throws Exception {
        JsonNode home = json("POST", "/real-estate", propertyData(), owner, 201);
        String path = "/real-estate/" + home.path("id").asLong();
        LocalDate end = START.plusDays(5);
        json("POST", path + "/archive", data("date", START.minusDays(1)), owner, 400);
        json("POST", path + "/archive", data("date", end), owner, 204);
        JsonNode archived = json("GET", path, null, owner, 200);
        assertThat(archived.path("isActive").asBoolean()).isFalse();
        assertThat(archived.path("assetId")).isEqualTo(home.path("assetId"));
        money(history(end.minusDays(1), end.minusDays(1)).get(0), "netWorth", "100000");
        money(history(end, end).get(0), "netWorth", "0");
        json("POST", path + "/restore", null, owner, 204);
        money(history(end, end).get(0), "netWorth", "0");
        money(json("GET", "/dashboard", null, owner, 200).path("netWorth"), "netWorth", "100000");
        json("POST", path + "/archive", null, owner, 204);
        json("DELETE", path, null, owner, 204);
        assertThat(history(START, START)).isEmpty();
        json("GET", path, null, owner, 404);
    }

    @Test
    void editingAnArchivedPropertyWithoutStatusPreservesItsOwnershipDates() throws Exception {
        Map<String, Object> input = propertyData();
        input.remove("isActive");
        JsonNode home = json("POST", "/real-estate", input, owner, 201);
        assertThat(home.path("isActive").asBoolean()).isTrue();
        String path = "/real-estate/" + home.path("id").asLong();
        LocalDate end = START.plusDays(5);
        json("POST", path + "/archive", data("date", end), owner, 204);
        input.put("name", "Renamed after archive");
        JsonNode edited = json("PUT", path, input, owner, 200);
        assertThat(edited.get("isActive").asBoolean()).isFalse();
        money(history(START, START).get(0), "netWorth", "100000");
        money(json("GET", "/dashboard", null, owner, 200).path("netWorth"), "netWorth", "0");
        // Legacy clients that explicitly send the status still work.
        input.put("active", true);
        assertThat(json("PUT", path, input, owner, 200).path("isActive").asBoolean()).isTrue();
        money(history(end, end).get(0), "netWorth", "0");
    }

    @Test
    void archivedPropertyFromLegacyDeletionCanBeRestoredOrRemovedWithoutAMirror() throws Exception {
        for (boolean restore : new boolean[] {true, false}) {
            LocalDate opening = START.minusYears(1);
            Map<String, Object> input = propertyData();
            input.put("purchaseDate", opening.toString());
            JsonNode home = json("POST", "/real-estate", input, owner, 201);
            long id = home.path("id").asLong();
            String path = "/real-estate/" + id;
            json("POST", path + "/archive", null, owner, 204);
            // Old Delete discarded the backing asset but left ownership history in place.
            jdbc.update("UPDATE real_estate_properties SET asset_id = NULL WHERE id = ?", id);
            jdbc.update("DELETE FROM assets WHERE id = ?", home.path("assetId").asLong());
            assertThat(
                            json("GET", path + "/removal", null, owner, 200)
                                    .path("canDelete")
                                    .asBoolean())
                    .isTrue();
            money(history(START, START).get(0), "netWorth", "100000");
            JsonNode years = json("GET", "/dashboard/yearly-balance", null, owner, 200);
            assertThat(years.path("years").path(0).asInt()).isEqualTo(opening.getYear());
            money(years.path("netWorth").get(0), "amount", "100000");
            if (restore) {
                json("POST", path + "/restore", null, owner, 204);
                JsonNode renewed = json("GET", path, null, owner, 200);
                assertThat(renewed.path("assetId").asLong()).isPositive();
                assertThat(renewed.path("isActive").asBoolean()).isTrue();
                money(
                        json("GET", "/dashboard", null, owner, 200).path("netWorth"),
                        "netWorth",
                        "100000");
            }
            json("DELETE", path, null, owner, 204);
            assertThat(history(START, START)).isEmpty();
            assertThat(json("GET", "/dashboard/yearly-balance", null, owner, 200).path("years"))
                    .isEmpty();
            assertThat(json("GET", "/assets/search", null, owner, 200).path("content")).isEmpty();
        }
    }

    @Test
    void deletingAnAlreadyOwnedPropertyKeepsASeparatelyEnteredMortgage() throws Exception {
        long loan =
                json("POST", "/liabilities", mortgage("EUR", "80000", "80000"), owner, 201)
                        .path("id")
                        .asLong();
        Map<String, Object> input = propertyData();
        input.put("mortgageId", loan);
        JsonNode home = json("POST", "/real-estate", input, owner, 201);
        String path = "/real-estate/" + home.path("id").asLong();
        JsonNode review = json("GET", path + "/removal", null, owner, 200);
        assertThat(review.path("linkedDebt").asBoolean()).isTrue();
        assertThat(review.path("canDelete").asBoolean()).isTrue();
        assertThat(review.hasNonNull("purchase")).isFalse();
        money(history(START, START).get(0), "netWorth", "20000");
        json("DELETE", path, null, owner, 204);
        money(json("GET", "/liabilities/" + loan, null, owner, 200), "currentBalance", "80000");
        money(history(START, START).get(0), "netWorth", "-80000");
    }

    @Test
    void reversingAPaymentDeletionRefreshesSavedBalances() throws Exception {
        LocalDate paymentDate = START.plusDays(2);
        JsonNode payment =
                json(
                        "POST",
                        "/transactions",
                        data(
                                "accountId",
                                account(owner),
                                "date",
                                paymentDate.toString(),
                                "amount",
                                "10",
                                "currency",
                                "EUR",
                                "type",
                                "EXPENSE",
                                "description",
                                "Day trip"),
                        owner,
                        201);
        String prior = "/dashboard/networth-history?startDate=" + START + "&endDate=" + START;
        money(json("GET", prior, null, owner, 200).get(0), "netWorth", "1000");
        Long observation =
                jdbc.queryForObject(
                        "SELECT id FROM net_worth WHERE user_id = ? AND CAST(snapshot_date AS TEXT) = ?",
                        Long.class,
                        owner.id(),
                        START.toString());
        jdbc.update("UPDATE net_worth SET reconstructed = FALSE WHERE id = ?", observation);
        json("DELETE", "/transactions/" + payment.path("id").asLong(), null, owner, 204);
        verifyObservedTotalOnReplay(paymentDate, "1000", "990");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT COUNT(*) FROM net_worth WHERE id = ?",
                                Integer.class,
                                observation))
                .isOne();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/real-estate", "/assets"})
    void reversingAValuationDeletionRefreshesSavedBalances(String resource) throws Exception {
        Map<String, Object> input =
                resource.equals("/real-estate")
                        ? propertyData()
                        : data(
                                "name",
                                "Vehicle",
                                "type",
                                "VEHICLE",
                                "quantity",
                                "1",
                                "purchaseDate",
                                START.toString(),
                                "purchasePrice",
                                "100000",
                                "currency",
                                "EUR");
        input.remove("currentValue");
        JsonNode subject = json("POST", resource, input, owner, 201);
        LocalDate effective = START.plusDays(2);
        String path = resource + "/" + subject.path("id").asLong() + "/valuations";
        json(
                "POST",
                path,
                data(
                        "effectiveDate",
                        effective.toString(),
                        "valuationMode",
                        "MANUAL",
                        "value",
                        "80000"),
                owner,
                201);
        json("DELETE", path + "/" + effective, null, owner, 200);
        verifyObservedTotalOnReplay(effective, "100000", "80000");
    }

    private void verifyObservedTotalOnReplay(LocalDate date, String deleted, String original)
            throws Exception {
        long action =
                jdbc.queryForObject(
                        "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                        Long.class,
                        owner.id());
        String snapshot = "/dashboard/networth-history?startDate=" + date + "&endDate=" + date;
        money(json("GET", snapshot, null, owner, 200).get(0), "netWorth", deleted);
        for (String step : new String[] {"undo", "redo"}) {
            assertThat(
                            jdbc.update(
                                    "UPDATE net_worth SET reconstructed = FALSE WHERE user_id = ?",
                                    owner.id()))
                    .isPositive();
            json("POST", "/history/" + action + "/" + step, null, owner, 200);
            money(
                    json("GET", snapshot, null, owner, 200).get(0),
                    "netWorth",
                    step.equals("undo") ? original : deleted);
        }
    }

    @Test
    void reversingPropertyDeletionRebuildsObservedTotalsFromPurchase() throws Exception {
        account(owner);
        JsonNode home = json("POST", "/real-estate", propertyData(), owner, 201);
        String path = "/real-estate/" + home.path("id").asLong();
        json("DELETE", path, null, owner, 204);
        long action =
                jdbc.queryForObject(
                        "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                        Long.class,
                        owner.id());
        String snapshot = "/dashboard/networth-history?startDate=" + START + "&endDate=" + START;
        for (String step : new String[] {"undo", "redo"}) {
            boolean undo = step.equals("undo");
            money(
                    json("GET", snapshot, null, owner, 200).get(0),
                    "netWorth",
                    undo ? "1000" : "101000");
            assertThat(
                            jdbc.update(
                                    "UPDATE net_worth SET reconstructed = FALSE WHERE user_id = ?",
                                    owner.id()))
                    .isPositive();
            json("POST", "/history/" + action + "/" + step, null, owner, 200);
            money(
                    json("GET", snapshot, null, owner, 200).get(0),
                    "netWorth",
                    undo ? "101000" : "1000");
            json("GET", path, null, owner, undo ? 200 : 404);
            json("GET", "/assets/" + home.path("assetId").asLong(), null, owner, undo ? 200 : 404);
        }
    }

    @Test
    void archivingAssetsAndLoansPreservesPositionsAndSupportsUndoAndFilters() throws Exception {
        JsonNode car =
                json(
                        "POST",
                        "/assets",
                        data(
                                "name",
                                "Car",
                                "type",
                                "VEHICLE",
                                "quantity",
                                "1",
                                "purchasePrice",
                                "150",
                                "currentPrice",
                                "150",
                                "currency",
                                "EUR",
                                "purchaseDate",
                                START.toString()),
                        owner,
                        201);
        String vehicle = "/assets/" + car.path("id").asLong();
        String debt = "/liabilities/" + loan(START);
        Auth other = register();
        for (String path : new String[] {vehicle, debt}) {
            json("POST", path + "/archive", null, other, 404);
            json("POST", path + "/archive", null, owner, 204);
            assertThat(json("GET", path, null, owner, 200).path("archivedOn").asText())
                    .isEqualTo(LocalDate.now().toString());
            long action =
                    jdbc.queryForObject(
                            "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                            Long.class,
                            owner.id());
            json("POST", "/history/" + action + "/undo", null, owner, 200);
            assertThat(json("GET", path, null, owner, 200).hasNonNull("archivedOn")).isFalse();
            json("POST", "/history/" + action + "/redo", null, owner, 200);
        }
        for (String list :
                new String[] {
                    "/assets/search?ownershipStatus=OWNED", "/liabilities/paged?archived=false"
                }) assertThat(json("GET", list, null, owner, 200).path("content")).isEmpty();
        for (String list :
                new String[] {
                    "/assets/search?ownershipStatus=ARCHIVED", "/liabilities/paged?archived=true"
                }) assertThat(json("GET", list, null, owner, 200).path("content")).hasSize(1);
        money(history(START, START).get(0), "netWorth", "-850");
        money(json("GET", "/dashboard", null, owner, 200).path("netWorth"), "netWorth", "-850");
        for (String path : new String[] {vehicle, debt}) {
            json("POST", path + "/restore", null, owner, 204);
            assertThat(json("GET", path, null, owner, 200).hasNonNull("archivedOn")).isFalse();
        }
    }

    @Test
    void allocationIncludesStandaloneDebtAfterJpaDecryption() throws Exception {
        account(owner);
        loan(START);
        JsonNode allocations = json("GET", "/dashboard/networth-allocation", null, owner, 200);
        BigDecimal sum = BigDecimal.ZERO;
        BigDecimal debt = BigDecimal.ZERO;
        for (JsonNode allocation : allocations) {
            BigDecimal value = allocation.path("value").decimalValue();
            sum = sum.add(value);
            if (value.signum() < 0) debt = debt.add(value);
        }
        assertThat(sum).isEqualByComparingTo("0");
        assertThat(debt).isEqualByComparingTo("-1000");
    }

    @Test
    void cryptoConversionRejectsAWholeFiatCentTolerance() throws Exception {
        long cash =
                json(
                                "POST",
                                "/accounts",
                                data(
                                        "name",
                                        "Bitcoin",
                                        "type",
                                        "CHECKING",
                                        "currency",
                                        "BTC",
                                        "initialBalance",
                                        "1"),
                                owner,
                                201)
                        .path("id")
                        .asLong();
        Map<String, Object> tx =
                data(
                        "accountId",
                        cash,
                        "type",
                        "EXPENSE",
                        "amount",
                        "0.005",
                        "currency",
                        "BTC",
                        "date",
                        LocalDate.now().toString(),
                        "originalAmount",
                        "100",
                        "originalCurrency",
                        "EUR",
                        "conversionRate",
                        "0.00001");
        json("POST", "/transactions", tx, owner, 400);
        tx.put("amount", "0.001");
        json("POST", "/transactions", tx, owner, 201);
        money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", "0.999");
    }

    @Test
    void smallDrawsAndRecurringAmountsKeepTheirPrecisionAndOmittedPatchFieldsStayUnchanged()
            throws Exception {
        for (String currency : new String[] {"BTC", "KWD"}) {
            String amount = currency.equals("BTC") ? "0.001000000000000001" : "1.234";
            long cash =
                    json(
                                    "POST",
                                    "/accounts",
                                    data(
                                            "name",
                                            currency,
                                            "type",
                                            "CHECKING",
                                            "currency",
                                            currency,
                                            "initialBalance",
                                            "0"),
                                    owner,
                                    201)
                            .path("id")
                            .asLong();
            long loan =
                    json("POST", "/liabilities", mortgage(currency, "2", "0"), owner, 201)
                            .path("id")
                            .asLong();
            long tranche =
                    json(
                                    "POST",
                                    "/liabilities/" + loan + "/tranches",
                                    data("plannedAmount", amount, "interestOnly", true),
                                    owner,
                                    201)
                            .path("id")
                            .asLong();
            assertThat(
                            json(
                                            "PATCH",
                                            "/tranches/" + tranche,
                                            data("notes", "Planned notes"),
                                            owner,
                                            200)
                                    .path("interestOnly")
                                    .asBoolean())
                    .isTrue();
            json(
                    "POST",
                    "/liabilities/" + loan + "/disburse",
                    data(
                            "amount",
                            amount,
                            "date",
                            LocalDate.now().toString(),
                            "toAccountId",
                            cash,
                            "trancheId",
                            tranche),
                    owner,
                    200);
            money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", amount);
            assertThat(
                            json(
                                            "PATCH",
                                            "/tranches/" + tranche,
                                            data("notes", "Drawn notes"),
                                            owner,
                                            200)
                                    .path("interestOnly")
                                    .asBoolean())
                    .isTrue();
            JsonNode recurring =
                    json(
                            "POST",
                            "/recurring-transactions",
                            data(
                                    "description",
                                    "Small recurring",
                                    "accountId",
                                    cash,
                                    "type",
                                    "EXPENSE",
                                    "amount",
                                    amount,
                                    "currency",
                                    currency,
                                    "frequency",
                                    "MONTHLY",
                                    "nextOccurrence",
                                    LocalDate.now().plusDays(1).toString()),
                            owner,
                            201);
            money(recurring, "amount", amount);
        }
    }

    @Test
    void interestRoundsOnlyAtTheMoneyBoundaryAndInsuranceStopsAtPayoff() throws Exception {
        Map<String, Object> loan = mortgage("EUR", "300000", "300000");
        loan.put("interestRate", "4.1");
        money(json("POST", "/liabilities", loan, owner, 201), "monthlyInterestCost", "1025.00");
        loan = mortgage("EUR", "10000", "10000");
        loan.putAll(
                data(
                        "minimumPayment",
                        "10000",
                        "insurancePercentage",
                        "1.2",
                        "endDate",
                        LocalDate.now().plusYears(1).toString()));
        long id = json("POST", "/liabilities", loan, owner, 201).path("id").asLong();
        money(
                json("GET", "/liabilities/" + id + "/breakdown", null, owner, 200),
                "projectedInsurance",
                "10");
        long cash = account(owner);
        Map<String, Object> payment = movement(cash, 10010, LocalDate.now());
        payment.putAll(
                data("liabilityId", id, "movementType", "REPAYMENT", "principalAmount", "10000"));
        json("POST", "/transactions", payment, owner, 201);
        money(
                json("GET", "/liabilities/" + id + "/breakdown", null, owner, 200),
                "projectedInsurance",
                "0");
        money(json("GET", "/liabilities/" + id, null, owner, 200), "effectiveMonthlyPayment", "0");
    }
}
