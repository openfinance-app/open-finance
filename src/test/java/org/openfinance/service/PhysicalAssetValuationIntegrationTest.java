package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.openfinance.util.ReportingClock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.test.context.TestPropertySource;

@TestPropertySource(
        properties = {
            "application.scheduled.net-worth-snapshot.mode=DAILY",
            "app.backup.directory=target/test-dbs/valuation-backups"
        })
class PhysicalAssetValuationIntegrationTest extends AuditApiTestSupport {
    @Value("${spring.datasource.url}")
    private String databaseUrl;

    private static final String MANUAL = "MANUAL";
    private static final String AUTOMATIC = "AUTOMATIC";
    private static final LocalDate TODAY = ReportingClock.today();
    private static final LocalDate PURCHASE = TODAY.minusYears(5);

    @BeforeEach
    void useEuros() {
        jdbc.update("UPDATE users SET base_currency = 'EUR' WHERE id = ?", owner.id());
    }

    private Map<String, Object> vehicle() {
        return data(
                "name",
                "Test vehicle",
                "type",
                "VEHICLE",
                "quantity",
                "1",
                "purchasePrice",
                "15000",
                "currentPrice",
                "12000",
                "currency",
                "EUR",
                "purchaseDate",
                PURCHASE.toString(),
                "condition",
                "GOOD",
                "acquisitionType",
                "PURCHASE");
    }

    private long create(Map<String, Object> request) throws Exception {
        return json("POST", "/assets", request, owner, 201).path("id").asLong();
    }

    private JsonNode get(String path) throws Exception {
        return json("GET", path, null, owner, 200);
    }

    private JsonNode add(String path, LocalDate day, String value) throws Exception {
        return json(
                "POST",
                path + "/valuations",
                data(
                        "effectiveDate",
                        day.toString(),
                        "valuationMode",
                        value == null ? AUTOMATIC : MANUAL,
                        "value",
                        value),
                owner,
                201);
    }

    private void worth(LocalDate date, String expected) throws Exception {
        money(history(date, date).get(0), "netWorth", expected);
    }

    @Test
    void acquisitionAloneCreatesNoAppraisalThatCouldOverrideABackdatedValuation() throws Exception {
        Map<String, Object> input = vehicle();
        input.remove("currentPrice");
        input.put("quantity", "2");
        String path = "/assets/" + create(input);
        String rows = path + "/valuations";
        money(get(path), "totalValue", "30000");
        assertThat(get(rows).path("entries")).isEmpty();
        worth(PURCHASE, "30000");
        worth(TODAY, "30000");

        input.put("purchasePrice", "14000");
        money(json("PUT", path, input, owner, 200), "totalValue", "28000");
        assertThat(get(rows).path("entries")).isEmpty();
        LocalDate appraised = PURCHASE.plusYears(3);
        money(add(path, appraised, "18000"), "totalValue", "18000");
        worth(appraised.minusDays(1), "28000");
        worth(appraised, "18000");
        worth(TODAY, "18000");

        money(add(path, appraised.plusYears(1), null), "totalValue", "14400");
        input.put("name", "Renamed car");
        money(json("PUT", path, input, owner, 200), "totalValue", "14400");
        assertThat(get(rows).path("entries")).hasSize(2);
        worth(TODAY, "14400");
    }

    @Test
    void correctingQuantityRedistributesTheManualTotalWithoutCreatingANewValuation()
            throws Exception {
        Map<String, Object> input = vehicle();
        input.remove("currentPrice");
        input.put("quantity", "2");
        String path = "/assets/" + create(input);
        LocalDate appraised = PURCHASE.plusYears(3);
        add(path, appraised, "18000");
        JsonNode appraisal = get(path + "/valuations").path("entries");
        input.put("quantity", "3");
        JsonNode corrected = json("PUT", path, input, owner, 200);
        money(corrected, "totalValue", "18000");
        money(corrected, "currentPrice", "6000");
        assertThat(get(path + "/valuations").path("entries")).isEqualTo(appraisal);
        worth(appraised.minusDays(1), "45000");
        worth(appraised, "18000");
        worth(TODAY, "18000");
    }

    @Test
    void giftWithoutAnAppraisalUsesTheReceivedTotalOnceAcrossAllUnits() throws Exception {
        Map<String, Object> gift = vehicle();
        gift.remove("currentPrice");
        gift.put("acquisitionType", "GIFT");
        gift.put("quantity", "3");
        gift.put("purchasePrice", "0");
        gift.put("receivedValue", "1000.01");
        String path = "/assets/" + create(gift);
        money(get(path), "totalValue", "1000.01");
        assertThat(get(path + "/valuations").path("entries")).isEmpty();
        worth(PURCHASE, "1000.01");
        worth(TODAY, "1000.01");
    }

    @Test
    void completingAPlanOpensAtThePurchaseTotalWithoutRecordingAnAppraisal() throws Exception {
        long bank = account(owner);
        Map<String, Object> item = vehicle();
        item.put("acquisitionType", "PLANNED");
        item.put("purchasePrice", "225.50");
        item.put("quantity", "2");
        item.put("currentPrice", "0");
        long id = create(item);
        item.put("acquisitionType", "PURCHASE");
        item.put("purchaseDate", TODAY.toString());
        item.remove("currentPrice");
        Map<String, Object> order =
                data(
                        "accountId",
                        bank,
                        "operationId",
                        UUID.randomUUID().toString(),
                        "plannedAssetId",
                        id,
                        "asset",
                        item);
        assertThat(json("POST", "/assets/purchase", order, owner, 201).path("assetId").asLong())
                .isEqualTo(id);
        money(get("/assets/" + id), "totalValue", "451");
        assertThat(get("/assets/" + id + "/valuations").path("entries")).isEmpty();
        money(get("/accounts/" + bank), "ownBalance", "549");
        worth(TODAY, "1000");
    }

    @Test
    void automaticFollowsTheLastEarlierValuationAndRecalculatesAfterCorrections() throws Exception {
        String path = "/assets/" + create(vehicle());
        String rows = path + "/valuations";
        LocalDate anchor = PURCHASE.plusYears(3);
        LocalDate start = PURCHASE.plusYears(4);
        add(path, anchor, "10800");
        add(path, start, null);
        worth(start, "9600");
        worth(TODAY, "12000");
        json("DELETE", rows + "/" + TODAY, null, owner, 200);
        worth(TODAY, "8640");
        money(get(path), "totalValue", "8640");
        json("PUT", rows + "/" + anchor, manual(anchor, "9900"), owner, 200);
        worth(start, "8800");
        worth(TODAY, "7920");
        money(get(path), "totalValue", "7920");
        json("DELETE", rows + "/" + anchor, null, owner, 200);
        worth(TODAY, "7500");
        money(get(path), "totalValue", "7500");
        json("POST", "/history/" + lastAction() + "/undo", null, owner, 200);
        worth(TODAY, "7920");
        json("PUT", rows + "/" + anchor, manual(anchor, "0"), owner, 200);
        money(get(path), "automaticValue", "0");
        money(get(path), "totalValue", "0");
        worth(TODAY, "0");
        add(path, anchor, null);
        worth(TODAY, "7500");
        json("PUT", rows + "/" + anchor, manual(anchor, "10800"), owner, 200);
        worth(TODAY, "8640");
    }

    @Test
    void manualDefaultKeepsCurrentPriceAndIndependentDatedEstimates() throws Exception {
        String path = "/assets/" + create(vehicle());
        JsonNode first = get(path);
        assertThat(first.path("valuationMode").asText()).isEqualTo(MANUAL);
        money(first, "totalValue", "12000");
        assertThat(first.hasNonNull("automaticValue")).isFalse();
        money(first, "depreciationBasis", "15000");
        assertThat(first.hasNonNull("depreciationRate")).isFalse();
        assertThat(first.hasNonNull("residualPercent")).isFalse();
        LocalDate early = PURCHASE.plusYears(1);
        LocalDate late = PURCHASE.plusYears(2);
        worth(PURCHASE, "15000");
        worth(TODAY, "12000");
        List<Map<String, Object>> initial = savedNetWorth();
        money(add(path, late, "13700"), "totalValue", "12000");
        money(add(path, early, "14400"), "totalValue", "12000");
        assertThat(savedNetWorth()).isEqualTo(initial);
        worth(early.minusDays(1), "15000");
        worth(early, "14400");
        worth(late.minusDays(1), "14400");
        worth(late, "13700");
        worth(TODAY.minusDays(1), "13700");
        add(path, early, "14300");
        worth(early, "14300");
        worth(late, "13700");
        Map<String, Object> edit = vehicle();
        edit.put("currentPrice", "9000");
        json("PUT", path, edit, owner, 200);
        worth(TODAY, "9000");
        worth(early, "14300");
        worth(late, "13700");
        JsonNode entries = get(path + "/valuations").path("entries");
        assertThat(entries).hasSize(3);
        money(entries.get(0), "value", "9000");
        money(entries.get(1), "value", "13700");
        money(entries.get(2), "value", "14300");
        assertThat(
                        jdbc.queryForList(
                                "SELECT recorded_value FROM physical_asset_valuations WHERE user_id = ?",
                                String.class,
                                owner.id()))
                .doesNotContain("12000", "13700", "9000");
    }

    @Test
    void normalDashboardRefreshRebuildsOnlyTheMissingMiddleMonths() throws Exception {
        String path = "/assets/" + create(vehicle());
        LocalDate start = TODAY.withDayOfMonth(1).minusMonths(13);
        LocalDate end = start.plusMonths(11);
        add(path, start.plusMonths(9), "13000");
        assertThat(history(start, end)).hasSize(12);
        add(path, start.plusMonths(3), "14100");
        List<Map<String, Object>> preserved = savedNetWorth();
        assertThat(preserved).hasSize(6);
        JsonNode refreshed =
                get("/dashboard/networth-history?startDate=" + start + "&endDate=" + end);
        assertThat(refreshed).hasSize(12);
        for (int month = 0; month < 12; month++) {
            JsonNode point = refreshed.get(month);
            assertThat(point.path("date").asText()).isEqualTo(start.plusMonths(month).toString());
            money(point, "netWorth", month < 3 ? "15000" : month < 9 ? "14100" : "13000");
        }
        assertThat(savedNetWorth()).containsAll(preserved);
        money(get(path), "totalValue", "12000");
    }

    @Test
    void automaticValuesReachPortfolioGainsAndHistoryAndFreezeOnSwitch() throws Exception {
        Map<String, Object> request = vehicle();
        request.remove("currentPrice");
        request.put("valuationMode", AUTOMATIC);
        String path = "/assets/" + create(request);
        JsonNode car = get(path);
        assertThat(car.path("valuationMode").asText()).isEqualTo(AUTOMATIC);
        assertThat(car.path("valuationEffectiveDate").asText()).isEqualTo(PURCHASE.toString());
        assertThat(car.path("usefulLifeYears").asInt()).isEqualTo(10);
        money(car, "depreciatedValue", "7500");
        money(car, "conditionAdjustedValue", "7500");
        money(car, "currentPrice", "7500");
        money(car, "totalValue", "7500");
        money(car, "unrealizedGain", "-7500");
        money(get("/assets?summary=true").get(0), "totalValue", "7500");
        worth(PURCHASE, "15000");
        worth(PURCHASE.plusYears(1), "12500");
        worth(TODAY, "7500");
        request.put("condition", null);
        request.put("depreciationRate", "10");
        request.put("residualPercent", "15.25");
        JsonNode revised = json("PUT", path, request, owner, 200);
        money(revised, "totalValue", "8857.35");
        money(revised, "depreciationRate", "10");
        money(revised, "residualPercent", "15.25");
        worth(PURCHASE.plusYears(1), "12500");
        worth(TODAY, "8857.35");
        request.put("valuationMode", MANUAL);
        request.put("currentPrice", "11000");
        json("PUT", path, request, owner, 200);
        worth(TODAY, "11000");
        worth(PURCHASE.plusYears(1), "12500");
        JsonNode timeline = get(path + "/valuations");
        assertThat(timeline.path("entries")).hasSize(2);
        JsonNode points = timeline.path("points");
        money(points.get(0), "value", "15000");
        money(points.get(points.size() - 1), "value", "11000");
    }

    @Test
    void switchingOnAnExistingItemIsProspectiveAndReversible() throws Exception {
        String path = "/assets/" + create(vehicle());
        LocalDate valuation = PURCHASE.plusYears(1);
        add(path, valuation, "12500");
        JsonNode dated = latestAssetChanges();
        assertThat(dated.path("effective_date").path("after").asText())
                .isEqualTo(valuation.toString());
        assertThat(new BigDecimal(dated.path("recorded_value").path("after").asText()))
                .isEqualByComparingTo("12500");
        money(add(path, TODAY, null), "totalValue", "7500");
        JsonNode automatic = latestAssetChanges();
        assertThat(automatic.path("valuation_mode").path("after").asText()).isEqualTo(AUTOMATIC);
        assertThat(automatic.path("current_price").path("after").isNull()).isTrue();
        long action =
                jdbc.queryForObject(
                        "SELECT MAX(id) FROM operation_history WHERE user_id=?",
                        Long.class,
                        owner.id());
        worth(valuation, "12500");
        worth(TODAY, "7500");
        json("POST", "/history/" + action + "/undo", null, owner, 200);
        money(get(path), "totalValue", "12000");
        worth(TODAY, "12000");
        json("POST", "/history/" + action + "/redo", null, owner, 200);
        money(get(path), "totalValue", "7500");
        worth(valuation, "12500");
        money(add(path, TODAY, "0"), "totalValue", "0");
        worth(TODAY, "0");
    }

    private JsonNode latestAssetChanges() throws Exception {
        JsonNode entry = get("/history?entityType=ASSET&size=1").path("content").get(0);
        return mapper.readTree(entry.path("changedFieldsJson").asText());
    }

    @Test
    void firstEditOfALegacyAssetPreservesItsPriorEstimateAndEarlierSnapshots() throws Exception {
        Map<String, Object> car = vehicle();
        long id = create(car);
        LocalDate prior = TODAY.minusYears(1).withDayOfMonth(1);
        jdbc.update("DELETE FROM physical_asset_valuations WHERE asset_id=?", id);
        jdbc.update(
                "UPDATE assets SET valuation_effective_date=NULL, valuation_recorded_at=? WHERE id=?",
                prior.minusDays(2).atTime(12, 0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME),
                id);
        worth(prior, "12000");
        List<Map<String, Object>> saved = savedNetWorth();
        car.put("currentPrice", "9500");
        json("PUT", "/assets/" + id, car, owner, 200);
        assertThat(savedNetWorth()).isNotEmpty().isEqualTo(saved);
        worth(prior, "12000");
        worth(TODAY, "9500");
        car.put("condition", "FAIR");
        saved = savedNetWorth();
        json("PUT", "/assets/" + id, car, owner, 200);
        assertThat(savedNetWorth()).isEqualTo(saved);
        assertThat(get("/assets/" + id + "/valuations").path("entries")).hasSize(2);
    }

    @Test
    void backdatingDoesNotConfirmAnUnknownLegacyValuationBoundary() throws Exception {
        Map<String, Object> car = vehicle();
        long id = create(car);
        String path = "/assets/" + id;
        Map<String, Object> payment = movement(account(owner), 100, TODAY.minusDays(10));
        payment.putAll(
                data("assetId", id, "movementType", "CAPITAL_IMPROVEMENT", "valuationChange", 100));
        long tx = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        jdbc.update("DELETE FROM physical_asset_valuations WHERE asset_id=?", id);
        jdbc.update(
                "UPDATE assets SET valuation_effective_date=NULL, valuation_recorded_at=NULL WHERE id=?",
                id);
        add(path, TODAY.minusDays(20), "13000");
        money(get(path), "totalValue", "12100");
        json("DELETE", "/transactions/" + tx, null, owner, 409);
        car.put("currentPrice", "12100");
        json("PUT", path, car, owner, 200);
        json("DELETE", "/transactions/" + tx, null, owner, 204);
        money(get(path), "totalValue", "12100");
        worth(TODAY.minusDays(15), "14000");
        worth(TODAY, "13100");
    }

    @Test
    void enhancementsOnlyIncreaseAutomaticValueByTheChosenAmount() throws Exception {
        Map<String, Object> request = vehicle();
        request.put("valuationMode", AUTOMATIC);
        long id = create(request);
        String path = "/assets/" + id;
        Map<String, Object> payment = movement(account(owner), 100, TODAY.minusDays(1));
        payment.put("assetId", id);
        payment.put("movementType", "CAPITAL_IMPROVEMENT");
        long tx = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        money(get(path), "totalValue", "7500");
        money(get(path), "totalCost", "15100");
        payment.put("valuationChange", "20.50");
        json("PUT", "/transactions/" + tx, payment, owner, 200);
        money(get(path), "totalValue", "7520.50");
        money(get(path), "automaticValue", "7520.50");
        worth(TODAY, "8420.50");
        add(path, TODAY, "12000");
        money(get(path), "totalValue", "12000");
        add(path, TODAY, null);
        money(get(path), "totalValue", "7520.50");
        json("DELETE", "/transactions/" + tx, null, owner, 204);
        money(get(path), "totalValue", "7500");
        money(get(path), "totalCost", "15000");
    }

    @Test
    void automaticEstimateOnlyAddsImprovementsOutsideTheAppraisal() throws Exception {
        long id = create(vehicle());
        String path = "/assets/" + id;
        LocalDate anchor = PURCHASE.plusYears(3);
        Map<String, Object> payment = movement(account(owner), 100, anchor.minusDays(1));
        payment.putAll(
                data(
                        "assetId",
                        id,
                        "movementType",
                        "CAPITAL_IMPROVEMENT",
                        "valuationChange",
                        "50"));
        long earlier = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        add(path, anchor, "10800");
        add(path, TODAY, null);
        money(get(path), "totalValue", "8640");
        money(get(path + "/valuations").path("entries").get(1), "includedIncrease", "50");
        payment.put("date", TODAY.minusDays(1).toString());
        payment.put("valuationChange", "25");
        long later = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        money(get(path), "automaticIncrease", "25");
        money(get(path), "totalValue", "8665");
        worth(TODAY, "9465");
        json("DELETE", "/transactions/" + earlier, null, owner, 204);
        money(get(path), "totalValue", "8665");
        money(get(path + "/valuations").path("entries").get(1), "includedIncrease", "0");
        worth(TODAY, "9565");
        json("DELETE", "/transactions/" + later, null, owner, 204);
        money(get(path), "totalValue", "8640");
        worth(TODAY, "9640");
    }

    @Test
    void changingTheVehicleValueLeavesTheFinancingAndRepaymentIntact() throws Exception {
        long id = create(vehicle());
        String path = "/assets/" + id;
        long bank = account(owner);
        long debt = loan(START);
        json(
                "PUT",
                "/liabilities/" + debt + "/asset-links",
                List.of(
                        data(
                                "assetId",
                                id,
                                "relationship",
                                "FINANCING",
                                "allocationPercentage",
                                100)),
                owner,
                200);
        Map<String, Object> payment = movement(bank, 100, TODAY.minusDays(2));
        payment.putAll(
                data("principalAmount", 100, "liabilityId", debt, "movementType", "REPAYMENT"));
        long tx = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        worth(TODAY, "12000");
        add(path, PURCHASE.plusYears(4), "13000");
        add(path, TODAY, null);
        worth(TODAY.minusDays(3), "13000");
        worth(TODAY.minusDays(1), "13000");
        worth(TODAY, "11700");
        add(path, TODAY, "11000");
        worth(TODAY, "11000");
        json("PUT", path + "/valuations/" + TODAY, manual(TODAY, "11500"), owner, 200);
        worth(TODAY, "11500");
        json("DELETE", path + "/valuations/" + TODAY, null, owner, 200);
        worth(TODAY, "13000");
        money(get("/accounts/" + bank), "ownBalance", "900");
        money(get("/liabilities/" + debt), "currentBalance", "900");
        money(get(path + "/liabilities").get(0), "allocatedBalance", "900");
        JsonNode repayment = get("/transactions/" + tx);
        assertThat(repayment.path("liabilityId").asLong()).isEqualTo(debt);
        money(repayment, "principalAmount", "100");
    }

    @Test
    void paidPurchaseAndSaleKeepCashSeparateAndTheClosedHistoryReadOnly() throws Exception {
        long accountId = account(owner);
        Map<String, Object> item = vehicle();
        item.put("acquisitionType", "PLANNED");
        item.put("currentPrice", "0");
        item.put("condition", null);
        item.put("purchasePrice", "182.50");
        item.put("quantity", "2");
        LocalDate acquired = TODAY.minusDays(100);
        item.put("purchaseDate", acquired.toString());
        // Exactly €0.365 per day during the first year, including a leap day.
        item.put(
                "depreciationRate",
                acquired.plusDays(365).equals(acquired.plusYears(1)) ? "36.5" : "36.6");
        long id = create(item);
        String path = "/assets/" + id;
        json("GET", path + "/valuations", null, owner, 400);
        worth(TODAY, "1000");
        item.put("acquisitionType", "PURCHASE");
        item.put("valuationMode", AUTOMATIC);
        Map<String, Object> purchase =
                data(
                        "accountId",
                        accountId,
                        "operationId",
                        UUID.randomUUID().toString(),
                        "plannedAssetId",
                        id,
                        "asset",
                        item);
        json("POST", "/assets/purchase", purchase, owner, 201);
        money(get("/accounts/" + accountId), "balance", "635");
        money(get(path), "totalValue", "328.50");
        money(get(path), "currentPrice", "164.25");
        worth(TODAY.minusDays(100), "1000");
        worth(TODAY, "963.50");
        JsonNode timeline = get(path + "/valuations");
        assertThat(timeline.path("entries")).hasSize(1);
        assertThat(timeline.path("entries").get(0).path("effectiveDate").asText())
                .isEqualTo(TODAY.minusDays(100).toString());
        LocalDate saleDate = TODAY.minusDays(20);
        Map<String, Object> sale =
                data(
                        "operationId",
                        UUID.randomUUID().toString(),
                        "accountId",
                        accountId,
                        "date",
                        saleDate.toString(),
                        "quantity",
                        "2",
                        "proceeds",
                        "300",
                        "fees",
                        "0");
        json("POST", path + "/sale", sale, owner, 201);
        money(get("/accounts/" + accountId), "balance", "935");
        money(get(path), "totalValue", "335.80");
        assertThat(get(path + "/valuations").path("asOf").asText()).isEqualTo(saleDate.toString());
        json(
                "POST",
                path + "/valuations",
                data("valuationMode", MANUAL, "effectiveDate", TODAY.toString(), "value", "300"),
                owner,
                400);
        String saleHistory = path + "/valuations/" + acquired;
        json("PUT", saleHistory, manual(acquired, "200"), owner, 400);
        json("DELETE", saleHistory, null, owner, 400);
        worth(saleDate.minusDays(1), "971.165");
        worth(saleDate, "935");
        worth(TODAY, "935");
    }

    @Test
    void automaticPeriodsCanBeBackdatedWithoutChangingALaterIndependentManualTotal()
            throws Exception {
        Map<String, Object> values = vehicle();
        values.put("quantity", "3");
        values.put("purchasePrice", "5000");
        values.put("currentPrice", "4000");
        String path = "/assets/" + create(values);
        LocalDate manual = TODAY.minusDays(20);
        LocalDate automatic = PURCHASE.plusYears(1);
        add(path, manual, "10700");
        money(add(path, automatic, null), "totalValue", "12000");
        worth(automatic.minusDays(1), "15000");
        worth(automatic, "12500");
        worth(PURCHASE.plusYears(2), "10714.285714285714");
        worth(manual, "10700");
        worth(TODAY, "12000");
        JsonNode latest = add(path, TODAY, "10000.000000000000000001");
        assertThat(latest.path("exactValues").path("totalValue").asText())
                .isEqualTo("10000.000000000000000001");
        JsonNode timeline = get(path + "/valuations");
        assertThat(timeline.path("entries")).hasSize(3);
        assertThat(timeline.path("entries").get(0).path("exactValues").path("value").asText())
                .isEqualTo("10000.000000000000000001");
        values.put("currentPrice", latest.path("exactValues").path("currentPrice").asText());
        values.put("name", "Name correction only");
        JsonNode edited = json("PUT", path, values, owner, 200);
        assertThat(edited.path("exactValues").path("totalValue").asText())
                .isEqualTo("10000.000000000000000001");
    }

    @Test
    void giftUsesReceivedValueOnceAndAnUnchangedEditDoesNotStartANewPeriod() throws Exception {
        Map<String, Object> gift = vehicle();
        gift.put("quantity", "3");
        gift.put("purchasePrice", "50");
        gift.put("receivedValue", "1000.0000");
        gift.put("acquisitionType", "GIFT");
        gift.put("valuationMode", AUTOMATIC);
        gift.put("condition", null);
        gift.remove("currentPrice");
        String path = "/assets/" + create(gift);
        money(get(path), "totalValue", "575");
        worth(PURCHASE, "1150");
        worth(TODAY, "575");
        List<Map<String, Object>> initial = savedNetWorth();
        gift.put("receivedValue", "1000");
        gift.put("notes", "No valuation change");
        gift.put("currentPrice", "0");
        json("PUT", path, gift, owner, 200);
        assertThat(get(path + "/valuations").path("entries")).hasSize(1);
        assertThat(savedNetWorth()).isEqualTo(initial);
    }

    @Test
    void correctingTheAssetTypeDoesNotLeaveAutomaticDepreciationOnAnInvestment() throws Exception {
        Map<String, Object> values = vehicle();
        values.put("valuationMode", AUTOMATIC);
        String path = "/assets/" + create(values);
        values.put("type", "COMMODITY");
        values.remove("valuationMode");
        values.put("currentPrice", "16000");
        JsonNode reclassified = json("PUT", path, values, owner, 200);
        money(reclassified, "totalValue", "16000");
        json("GET", path + "/valuations", null, owner, 400);
        json(
                "POST",
                path + "/valuations",
                data("effectiveDate", TODAY.toString(), "valuationMode", MANUAL, "value", "1"),
                owner,
                400);
        values.put("type", "VEHICLE");
        values.put("valuationMode", AUTOMATIC);
        money(json("PUT", path, values, owner, 200), "totalValue", "7500");
        assertThat(get(path + "/valuations").path("entries")).hasSize(2);
        worth(PURCHASE.plusYears(1), "12500");
    }

    @Test
    void encryptedBackupRemapsTheAssetAndRetainsManualAndAutomaticPeriods() throws Exception {
        assumeTrue(databaseUrl.startsWith("jdbc:sqlite:"), "User backup archives are SQLite-only");
        String path = "/assets/" + create(vehicle());
        LocalDate prior = PURCHASE.plusYears(4);
        add(path, prior, "13300");
        add(path, TODAY, null);
        JsonNode backup =
                json(
                        "POST",
                        "/backup/create",
                        data("description", "Valuation history"),
                        owner,
                        201);
        add(path, TODAY, "1");
        json(
                "POST",
                "/backup/restore/" + backup.path("id").asLong(),
                data("masterPassword", MASTER),
                owner,
                200);
        JsonNode restored = get("/assets").get(0);
        money(restored, "totalValue", "11970");
        JsonNode rows =
                get("/assets/" + restored.path("id").asLong() + "/valuations").path("entries");
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).path("valuationMode").asText()).isEqualTo(AUTOMATIC);
        money(rows.get(1), "value", "13300");
        worth(prior, "13300");
        worth(TODAY, "11970");
    }

    @Test
    void allStoredValuationsSurviveMasterPasswordRotation() throws Exception {
        String path = "/assets/" + create(vehicle());
        LocalDate prior = PURCHASE.plusYears(4);
        add(path, prior, "13300");
        add(path, TODAY, null);
        String query =
                "SELECT recorded_value FROM physical_asset_valuations WHERE user_id = ? ORDER BY id";
        List<String> stored = jdbc.queryForList(query, String.class, owner.id());
        assertThat(stored).hasSize(3);
        JsonNode rotated =
                json(
                        "PUT",
                        "/users/me/master-password",
                        data(
                                "currentMasterPassword",
                                MASTER,
                                "newMasterPassword",
                                "ValuationReplacement123!"),
                        owner,
                        200);
        owner = new Auth(owner.id(), owner.token(), rotated.path("encryptionKey").asText());
        assertThat(jdbc.queryForList(query, String.class, owner.id()))
                .hasSize(3)
                .doesNotContainAnyElementsOf(stored)
                .doesNotContain("13300", "12000", "15000");
        money(get(path), "totalValue", "11970");
        money(get(path + "/valuations").path("entries").get(1), "value", "13300");
        worth(prior, "13300");
        worth(TODAY, "11970");
    }

    @Test
    void validatesRatesBasisOwnershipAndDatesWithoutChangingTheItem() throws Exception {
        Map<String, Object> request = vehicle();
        request.put("type", "JEWELRY");
        String path = "/assets/" + create(request) + "/valuations";
        Map<String, Object> estimate =
                data("valuationMode", MANUAL, "effectiveDate", TODAY.toString(), "value", "50");
        Auth other = register();
        json("GET", path, null, other, 404);
        json("POST", path, estimate, other, 404);
        for (LocalDate day : List.of(TODAY.plusDays(1), PURCHASE.minusDays(1))) {
            estimate.put("effectiveDate", day.toString());
            json("POST", path, estimate, owner, 400);
        }
        estimate.put("effectiveDate", TODAY.toString());
        estimate.put("value", "-1");
        json("POST", path, estimate, owner, 400);
        estimate.remove("value");
        json("POST", path, estimate, owner, 400);
        estimate.put("valuationMode", AUTOMATIC);
        estimate.put("residualPercent", "10");
        json("POST", path, estimate, owner, 400);
        request.put("valuationMode", AUTOMATIC);
        for (String invalid : List.of("-1", "0", "100.01", "5.123")) {
            request.put("depreciationRate", invalid);
            estimate.put("depreciationRate", invalid);
            json("POST", "/assets", request, owner, 400);
            json("POST", path, estimate, owner, 400);
        }
        request.put("depreciationRate", "10");
        request.put("residualPercent", "101");
        json("POST", "/assets", request, owner, 400);
        request.put("residualPercent", "0");
        String custom = "/assets/" + create(request);
        money(get(custom), "totalValue", "8857.35");
        request.put("type", "STOCK");
        json("POST", "/assets", request, owner, 400);
        request.put("type", "VEHICLE");
        request.put("acquisitionType", "PLANNED");
        request.put("currentPrice", "0");
        json("POST", "/assets", request, owner, 400);
        request.put("acquisitionType", "GIFT");
        request.put("purchasePrice", "0");
        json("POST", "/assets", request, owner, 400);
        assertThat(get(path).path("entries")).hasSize(1);
    }

    private long lastAction() {
        return jdbc.queryForObject(
                "SELECT MAX(id) FROM operation_history WHERE user_id = ?", Long.class, owner.id());
    }

    private Map<String, Object> manual(LocalDate date, String amount) {
        return data("valuationMode", MANUAL, "effectiveDate", date.toString(), "value", amount);
    }

    @Test
    void editMovesOnlyTheSelectedDayAndRemovesHiddenRevisionsWithUndoAndRedo() throws Exception {
        String path = "/assets/" + create(vehicle());
        String rows = path + "/valuations";
        LocalDate old = PURCHASE.plusYears(1);
        LocalDate moved = PURCHASE.plusYears(2);
        LocalDate next = PURCHASE.plusYears(3);
        add(path, old, "14400");
        add(path, old, "14200");
        add(path, next, "13700");
        worth(old, "14200");
        worth(moved, "14200");
        worth(next, "13700");
        worth(TODAY, "12000");
        long id = get(rows).path("entries").get(2).path("id").asLong();
        JsonNode result =
                json(
                        "PUT",
                        rows + "/" + old + "?revision=" + id,
                        manual(moved, "13999.95"),
                        owner,
                        200);
        long action = lastAction();
        money(result, "totalValue", "12000");
        assertThat(get(rows).path("entries")).hasSize(3);
        worth(old, "15000");
        worth(moved, "13999.95");
        worth(next, "13700");
        json("POST", "/history/" + action + "/undo", null, owner, 200);
        worth(old, "14200");
        worth(moved, "14200");
        json("POST", "/history/" + action + "/redo", null, owner, 200);
        worth(old, "15000");
        worth(moved, "13999.95");
        json("DELETE", rows + "/" + moved, null, owner, 200);
        worth(moved, "15000");
        worth(next, "13700");
        worth(TODAY, "12000");
    }

    @Test
    void deletingTheLastTwoManualValuationsFallsBackToPurchaseWithoutResurrectingDuplicates()
            throws Exception {
        Map<String, Object> item = vehicle();
        item.put("name", "Tiguan");
        item.put("purchasePrice", "26000");
        item.put("currentPrice", "26000");
        String path = "/assets/" + create(item);
        LocalDate previous = TODAY.minusYears(1);
        add(path, TODAY, "15000");
        add(path, previous, "15000");
        String rows = path + "/valuations";
        money(
                json("PUT", rows + "/" + TODAY, manual(TODAY, "14300"), owner, 200),
                "totalValue",
                "14300");
        worth(previous, "15000");
        worth(TODAY, "14300");
        money(json("DELETE", rows + "/" + TODAY, null, owner, 200), "totalValue", "15000");
        long action = lastAction();
        assertThat(get(rows).path("entries")).hasSize(1);
        worth(TODAY, "15000");
        json("POST", "/history/" + action + "/undo", null, owner, 200);
        worth(TODAY, "14300");
        json("POST", "/history/" + action + "/redo", null, owner, 200);
        money(json("DELETE", rows + "/" + previous, null, owner, 200), "totalValue", "26000");
        assertThat(get(rows).path("entries")).isEmpty();
        worth(previous, "26000");
        worth(TODAY, "26000");
        money(add(path, previous, "11000"), "totalValue", "11000");
        assertThat(get(rows).path("entries")).hasSize(1);
    }

    @Test
    void correctionsToAutomaticAssumptionsAreDatedAndRestoredWhenANewerRowIsRemoved()
            throws Exception {
        String path = "/assets/" + create(vehicle());
        String rows = path + "/valuations";
        LocalDate start = PURCHASE.plusYears(1);
        add(path, start, "13000");
        Map<String, Object> settings =
                data(
                        "effectiveDate",
                        start.toString(),
                        "valuationMode",
                        AUTOMATIC,
                        "depreciationRate",
                        "10.00",
                        "residualPercent",
                        "25.75",
                        "condition",
                        "EXCELLENT");
        money(json("PUT", rows + "/" + start, settings, owner, 200), "totalValue", "12000");
        worth(start.minusDays(1), "15000");
        worth(start, "14175");
        worth(PURCHASE.plusYears(2), "12757.50");
        worth(TODAY, "12000");
        settings.put("depreciationRate", "20");
        settings.put("residualPercent", "50");
        settings.put("condition", "FAIR");
        json("PUT", rows + "/" + start, settings, owner, 200);
        worth(start, "10800");
        worth(PURCHASE.plusYears(4), "7500");
        JsonNode restored = json("DELETE", rows + "/" + TODAY, null, owner, 200);
        money(restored, "totalValue", "7500");
        money(restored, "depreciationRate", "20");
        money(restored, "residualPercent", "50");
        assertThat(restored.path("condition").asText()).isEqualTo("FAIR");
        assertThat(restored.path("valuationMode").asText()).isEqualTo(AUTOMATIC);
        worth(TODAY, "7500");
        JsonNode points = get(rows).path("points");
        money(points.get(points.size() - 1), "value", "7500");
        json("PUT", rows + "/" + start, manual(start, "0"), owner, 200);
        worth(TODAY, "0");
    }

    @Test
    void editsAndDeletesRequireOwnershipAValidDateAndTheVisibleRevision() throws Exception {
        String path = "/assets/" + create(vehicle());
        String rows = path + "/valuations";
        String current = rows + "/" + TODAY;
        Auth other = register();
        json("PUT", current, manual(TODAY, "0"), other, 404);
        json("DELETE", current, null, other, 404);
        long id = get(rows).path("entries").get(0).path("id").asLong();
        add(path, TODAY, "11000");
        add(path, PURCHASE, "14200");
        json("PUT", current + "?revision=" + id, manual(TODAY, "0"), owner, 400);
        json("DELETE", current + "?revision=" + id, null, owner, 400);
        json("DELETE", rows + "/" + TODAY.minusDays(1), null, owner, 400);
        json("PUT", current, manual(TODAY.plusDays(1), "99"), owner, 400);
        json("PUT", current, manual(PURCHASE, "99"), owner, 400);
        json("PUT", current, manual(TODAY, "-1"), owner, 400);
        assertThat(get(rows).path("entries")).hasSize(2);
        worth(PURCHASE, "14200");
        worth(TODAY, "11000");
    }

    @Test
    void legacyTotalsWithoutARowIdCanBeEditedOrRemoved() throws Exception {
        long id = create(vehicle());
        String path = "/assets/" + id;
        String rows = path + "/valuations";
        for (String method : List.of("PUT", "DELETE")) {
            jdbc.update("DELETE FROM physical_asset_valuations WHERE asset_id=?", id);
            jdbc.update("UPDATE assets SET valuation_effective_date=NULL WHERE id=?", id);
            String date = get(rows).path("entries").get(0).path("effectiveDate").asText();
            boolean edit = "PUT".equals(method);
            json(
                    method,
                    rows + "/" + date + "?revision=0",
                    edit ? manual(TODAY, "9500") : null,
                    owner,
                    200);
            money(get(path), "totalValue", edit ? "9500" : "15000");
            assertThat(get(rows).path("entries")).hasSize(edit ? 1 : 0);
        }
    }

    @Test
    void removingTheFinalEstimateKeepsOnlyTheExplicitIncreaseAndItCanStillBeReversed()
            throws Exception {
        long id = create(vehicle());
        String path = "/assets/" + id;
        long accountId = account(owner);
        Map<String, Object> payment = movement(accountId, 100, TODAY.minusDays(2));
        payment.putAll(
                data(
                        "assetId",
                        id,
                        "movementType",
                        "CAPITAL_IMPROVEMENT",
                        "valuationChange",
                        "20.50"));
        long tx = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        money(
                json("DELETE", path + "/valuations/" + TODAY, null, owner, 200),
                "totalValue",
                "15020.50");
        worth(TODAY, "15920.50");
        json("DELETE", "/transactions/" + tx, null, owner, 204);
        money(get(path), "totalValue", "15000");
        worth(TODAY, "16000");
        assertThat(get(path + "/valuations").path("entries")).isEmpty();
    }

    @Test
    void purchaseCorrectionsStillWorkAfterTheOnlyRowWasDeleted() throws Exception {
        Map<String, Object> input = vehicle();
        String path = "/assets/" + create(input);
        String rows = path + "/valuations";
        json("DELETE", rows + "/" + TODAY, null, owner, 200);
        input.put("currentPrice", "15000");
        input.put("purchasePrice", "15700");
        input.put("quantity", "2");
        JsonNode corrected = json("PUT", path, input, owner, 200);
        money(corrected, "totalValue", "31400");
        money(corrected, "currentPrice", "15700");
        assertThat(get(rows).path("entries")).isEmpty();
        worth(PURCHASE, "31400");
        worth(TODAY, "31400");
        input.put("currentPrice", "10000");
        money(json("PUT", path, input, owner, 200), "totalValue", "20000");
        assertThat(get(rows).path("entries")).hasSize(1);
        worth(TODAY, "20000");
    }

    @Test
    void restoringAnAutomaticPeriodPreservesItsOriginalBasisAfterACostCorrection()
            throws Exception {
        Map<String, Object> input = vehicle();
        input.put("valuationMode", AUTOMATIC);
        String path = "/assets/" + create(input);
        input.put("purchasePrice", "30000");
        money(json("PUT", path, input, owner, 200), "totalValue", "15000");
        String rows = path + "/valuations";
        JsonNode restored = json("DELETE", rows + "/" + TODAY, null, owner, 200);
        money(restored, "totalValue", "7500");
        money(restored, "depreciationBasis", "15000");
        money(restored, "totalCost", "30000");
        worth(TODAY, "7500");
        input.put("name", "Another name");
        money(json("PUT", path, input, owner, 200), "totalValue", "7500");
        assertThat(get(rows).path("entries")).hasSize(1);
        input.put("depreciationRate", "10");
        money(json("PUT", path, input, owner, 200), "totalValue", "8857.35");
        worth(TODAY, "8857.35");
        input.put("purchasePrice", "20000");
        money(json("PUT", path, input, owner, 200), "totalValue", "11809.80");
        worth(TODAY, "11809.80");
    }

    @Test
    void editingAnOlderRecordedTotalDoesNotAbsorbALaterImprovement() throws Exception {
        long id = create(vehicle());
        String path = "/assets/" + id;
        String rows = path + "/valuations";
        long accountId = account(owner);
        Map<String, Object> payment = movement(accountId, 100, TODAY.minusDays(2));
        payment.putAll(
                data(
                        "assetId",
                        id,
                        "movementType",
                        "CAPITAL_IMPROVEMENT",
                        "valuationChange",
                        "20.50"));
        long tx = json("POST", "/transactions", payment, owner, 201).path("id").asLong();
        JsonNode points = get(rows).path("points");
        money(points.get(0), "automaticIncrease", "0");
        money(points.get(points.size() - 1), "automaticIncrease", "20.50");
        JsonNode revised = json("PUT", rows + "/" + TODAY, manual(TODAY, "14000"), owner, 200);
        money(revised, "totalValue", "14020.50");
        worth(TODAY, "14920.50");
        json("DELETE", "/transactions/" + tx, null, owner, 204);
        money(get(path), "totalValue", "14000");
        worth(TODAY, "15000");
    }
}
