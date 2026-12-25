package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doReturn;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.openfinance.provider.InseeHousingIndices;
import org.openfinance.util.HousingPriceIndex;
import org.openfinance.util.LocalDateTimeConverter;
import org.openfinance.util.ReportingClock;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@TestPropertySource(
        properties = {
            "application.scheduled.net-worth-snapshot.mode=DAILY",
            "app.property-indices.online=false"
        })
class PropertyValuationIntegrationTest extends AuditApiTestSupport {
    private static final LocalDate TODAY = ReportingClock.today();
    private static final LocalDate PURCHASE = TODAY.minusYears(5);
    private static final String REGION = "010567130";
    private static final String REFRESH = "/real-estate/valuations/refresh";
    @MockitoSpyBean private InseeHousingIndices indices;

    @BeforeEach
    void useEuros() {
        jdbc.update("UPDATE users SET base_currency = 'EUR' WHERE id = ?", owner.id());
    }

    private Map<String, Object> input() {
        return data(
                "name",
                "Home",
                "propertyType",
                "RESIDENTIAL",
                "address",
                "69003 Lyon, France",
                "purchasePrice",
                "250000",
                "purchaseDate",
                PURCHASE.toString(),
                "currency",
                "EUR",
                "acquisitionType",
                "PURCHASE");
    }

    private JsonNode get(String path) throws Exception {
        return json("GET", path, null, owner, 200);
    }

    private void worth(LocalDate date, String expected) throws Exception {
        money(history(date, date).get(0), "netWorth", expected);
    }

    private Map<String, Object> valuation(LocalDate date, String value) {
        return data(
                "effectiveDate",
                date.toString(),
                "valuationMode",
                value == null ? "AUTOMATIC" : "MANUAL",
                "value",
                value);
    }

    @Test
    void acquisitionDoesNotOverrideBackdatedAppraisalsAndEditsPreserveThem() throws Exception {
        Map<String, Object> request = input();
        JsonNode created = json("POST", "/real-estate", request, owner, 201);
        String path = "/real-estate/" + created.path("id");
        String rows = path + "/valuations";
        money(created, "currentValue", "250000");
        assertThat(get(rows).path("entries")).isEmpty();
        LocalDate appraised = PURCHASE.plusYears(3);
        worth(appraised, "250000");
        money(
                json("POST", rows, valuation(appraised, "284000"), owner, 201),
                "currentValue",
                "284000");
        worth(appraised.minusDays(1), "250000");
        worth(appraised, "284000");
        request.put("name", "Renamed");
        request.put("purchasePrice", "230000");
        money(json("PUT", path, request, owner, 200), "currentValue", "284000");
        money(get(path + "/equity"), "equity", "284000");
        money(get(path + "/roi"), "currentValue", "284000");
        money(get("/assets/" + created.path("assetId")), "totalValue", "284000");
        assertThat(get(rows).path("entries")).hasSize(1);
        worth(PURCHASE, "230000");
        worth(TODAY, "284000");
    }

    @Test
    void missingLegacyHistoryPreservesTheCurrentAppraisalUntilExplicitlyRemoved() throws Exception {
        Map<String, Object> request = input();
        request.put("currentValue", "290000");
        JsonNode created = json("POST", "/real-estate", request, owner, 201);
        String path = "/real-estate/" + created.path("id");
        String rows = path + "/valuations";
        assertThat(get(rows).path("entries")).hasSize(1);
        jdbc.update(
                "DELETE FROM real_estate_value_history WHERE property_id=?",
                created.path("id").asLong());
        LocalDate appraised = TODAY.minusMonths(1);
        jdbc.update(
                "UPDATE real_estate_properties SET updated_at=? WHERE id=?",
                new LocalDateTimeConverter()
                        .convertToDatabaseColumn(
                                ReportingClock.startOfDay(appraised).plusHours(12)),
                created.path("id").asLong());
        money(get(rows).path("entries").get(0), "value", "290000");
        assertThat(get(rows).path("entries").get(0).path("effectiveDate").asText())
                .isEqualTo(appraised.toString());
        worth(appraised.minusDays(1), "250000");
        worth(appraised, "290000");
        worth(TODAY, "290000");
        request.remove("currentValue");
        request.put("name", "Legacy home");
        money(json("PUT", path, request, owner, 200), "currentValue", "290000");
        JsonNode preserved = get(rows).path("entries").get(0);
        assertThat(preserved.path("id").asLong()).isPositive();
        money(json("DELETE", rows + "/" + appraised, null, owner, 200), "currentValue", "250000");
        assertThat(get(rows).path("entries")).isEmpty();
        worth(TODAY, "250000");
    }

    @Test
    void firstImprovementKeepsAnUndatedLegacyAppraisal() throws Exception {
        long cash = account(owner);
        Map<String, Object> request = input();
        request.put("currentValue", "290000");
        long id = json("POST", "/real-estate", request, owner, 201).path("id").asLong();
        jdbc.update("DELETE FROM real_estate_value_history WHERE property_id=?", id);
        Map<String, Object> improvement = movement(cash, 200, TODAY);
        improvement.putAll(
                data(
                        "realEstateId",
                        id,
                        "movementType",
                        "CAPITAL_IMPROVEMENT",
                        "valuationChange",
                        200));
        json("POST", "/transactions", improvement, owner, 201);
        money(get("/real-estate/" + id), "currentValue", "290200");
        money(get("/real-estate/" + id + "/valuations").path("entries").get(0), "value", "290000");
        worth(TODAY, "291000");
    }

    @Test
    void anAppraisalWithinTheCoveredQuartersEnablesAnOlderHome() throws Exception {
        Map<String, Object> request = input();
        request.put("purchaseDate", "1980-03-01");
        String path =
                "/real-estate/" + json("POST", "/real-estate", request, owner, 201).path("id");
        String rows = path + "/valuations";
        json("GET", rows + "/preview?date=" + TODAY, null, owner, 204);
        LocalDate appraised = LocalDate.parse("2021-08-01");
        json("POST", rows, valuation(appraised, "200000"), owner, 201);
        money(get(rows + "/preview?date=" + TODAY), "referenceValue", "200000");
        request.put("purchaseDate", appraised.plusDays(2).toString());
        json("PUT", path, request, owner, 400);
        money(get(path), "currentValue", "200000");
        json("POST", rows, valuation(TODAY, null), owner, 201);
        json("DELETE", rows + "/" + appraised, null, owner, 400);
        money(get(rows).path("estimate"), "referenceValue", "200000");
        json("DELETE", rows + "/" + TODAY, null, owner, 200);
        money(json("DELETE", rows + "/" + appraised, null, owner, 200), "currentValue", "250000");
    }

    @Test
    void aLaterManualValuationDoesNotLeaveEarlierAutomaticPeriodsWithoutABasis() throws Exception {
        Map<String, Object> request = input();
        request.put("purchaseDate", "1980-03-01");
        long id = json("POST", "/real-estate", request, owner, 201).path("id").asLong();
        String rows = "/real-estate/" + id + "/valuations";
        LocalDate appraised = LocalDate.parse("2021-08-01");
        LocalDate automatic = LocalDate.parse("2023-04-01");
        json("POST", rows, valuation(appraised, "125300"), owner, 201);
        json("POST", rows, valuation(automatic, null), owner, 201);
        json("POST", rows, valuation(TODAY, "211000"), owner, 201);
        json("DELETE", rows + "/" + appraised, null, owner, 400);
        json("PUT", rows + "/" + appraised, valuation(appraised, "0"), owner, 400);
        worth(automatic, "137000");
        worth(TODAY, "211000");
        json("DELETE", rows + "/" + automatic, null, owner, 200);
        json("DELETE", rows + "/" + appraised, null, owner, 200);
        worth(automatic, "250000");
        worth(TODAY, "211000");
    }

    @Test
    void automaticEstimatesFollowRegionalQuartersAndTheLastIndependentAppraisal() throws Exception {
        Map<String, Object> request = input();
        request.put("purchaseDate", "2021-08-01");
        request.put("purchasePrice", "125300");
        JsonNode created = json("POST", "/real-estate", request, owner, 201);
        String path = "/real-estate/" + created.path("id");
        String rows = path + "/valuations";
        LocalDate start = LocalDate.parse("2021-08-02");
        JsonNode preview = get(rows + "/preview?date=" + start);
        BigDecimal latest = indices.find(REGION).observations().lastEntry().getValue();
        String expected = latest.movePointRight(3).toPlainString();
        assertThat(preview.path("series").asText()).isEqualTo("010567130");
        money(preview, "baseIndex", "125.3");
        money(preview, "value", expected);
        assertThat(get(rows).path("entries")).isEmpty();
        money(json("POST", rows, valuation(start, null), owner, 201), "currentValue", expected);
        worth(LocalDate.parse("2021-09-29"), "125300");
        worth(LocalDate.parse("2021-09-30"), "130400");
        worth(LocalDate.parse("2022-10-01"), "139700");
        worth(LocalDate.parse("2024-06-30"), "129700");
        JsonNode indexed = get(rows);
        assertThat(indexed.path("entries")).hasSize(1);
        money(indexed.path("estimate"), "index", latest.toPlainString());
        assertThat(json("POST", "/real-estate/valuations/refresh", null, owner, 200).asInt())
                .isZero();
        String stored =
                jdbc.queryForObject(
                        "SELECT market_index FROM real_estate_value_history WHERE property_id=?",
                        String.class,
                        created.path("id").asLong());
        if (owner.session() != null) assertThat(stored).doesNotContain("010567130");

        LocalDate reference = LocalDate.parse("2022-10-01");
        money(
                json("POST", rows, valuation(reference, "279400"), owner, 201),
                "currentValue",
                "279400");
        LocalDate resumed = LocalDate.parse("2023-04-01");
        money(
                json("POST", rows, valuation(resumed, null), owner, 201),
                "currentValue",
                latest.multiply(new BigDecimal("2000")).toPlainString());
        worth(resumed.minusDays(1), "279400");
        worth(resumed, "274000");
        money(
                json("PUT", rows + "/" + reference, valuation(reference, "139700"), owner, 200),
                "currentValue",
                expected);
        money(get("/assets/" + created.path("assetId")), "totalValue", expected);
        worth(resumed, "137000");
        money(json("DELETE", rows + "/" + resumed, null, owner, 200), "currentValue", "139700");
        money(json("DELETE", rows + "/" + reference, null, owner, 200), "currentValue", expected);
        money(json("DELETE", rows + "/" + start, null, owner, 200), "currentValue", "125300");
        assertThat(get(rows).path("entries")).isEmpty();
        worth(TODAY, "125300");
    }

    @Test
    void revisionsRefreshOnlyActivePeriodsOnceAndInvalidateStoredWorth() throws Exception {
        Map<String, Object> request = input();
        request.put("purchaseDate", "2021-08-01");
        request.put("purchasePrice", "125300");
        JsonNode created = json("POST", "/real-estate", request, owner, 201);
        String path = "/real-estate/" + created.path("id");
        String rows = path + "/valuations";
        LocalDate start = LocalDate.parse("2021-08-02");
        json("POST", rows, valuation(start, null), owner, 201);
        HousingPriceIndex original = indices.find(REGION);
        NavigableMap<LocalDate, BigDecimal> revised = new TreeMap<>(original.observations());
        LocalDate revisedDate = revised.lastKey();
        String previous = revised.get(revisedDate).movePointRight(3).toPlainString();
        worth(revisedDate, previous);
        money(get("/dashboard").path("netWorth"), "netWorth", previous);
        revised.put(revisedDate, new BigDecimal("140.2"));
        doReturn(new HousingPriceIndex(REGION, original.published().plusDays(1), revised))
                .when(indices)
                .find(REGION);
        assertThat(json("POST", REFRESH, null, owner, 200).asInt()).isOne();
        money(get(path), "currentValue", "140200");
        money(get("/dashboard").path("netWorth"), "netWorth", "140200");
        money(get("/assets/" + created.path("assetId")), "totalValue", "140200");
        money(get(rows).path("estimate"), "index", "140.2");
        worth(revisedDate, "140200");
        assertThat(json("POST", REFRESH, null, owner, 200).asInt()).isZero();
        json("POST", rows, valuation(TODAY, "245000"), owner, 201);
        revised.put(revisedDate, new BigDecimal("151.4"));
        doReturn(new HousingPriceIndex(REGION, original.published().plusDays(2), revised))
                .when(indices)
                .find(REGION);
        assertThat(json("POST", REFRESH, null, owner, 200).asInt()).isZero();
        money(get(path), "currentValue", "245000");
        worth(revisedDate, "140200");
    }

    @Test
    void protectsTheSelectedAreaWhenChangingAnAddressOrRemovingALaterAppraisal() throws Exception {
        Map<String, Object> request = input();
        String path =
                "/real-estate/" + json("POST", "/real-estate", request, owner, 201).path("id");
        String rows = path + "/valuations";
        json("POST", rows, valuation(PURCHASE, null), owner, 201);
        request.put("address", "69002 Lyon");
        json("PUT", path, request, owner, 200);
        request.put("address", "Paris, France");
        json("PUT", path, request, owner, 400);
        json("POST", rows, valuation(TODAY, "260000"), owner, 201);
        json("PUT", path, request, owner, 200);
        json("DELETE", rows + "/" + TODAY, null, owner, 400);
        money(get(path), "currentValue", "260000");
        assertThat(get(rows + "/preview?date=" + TODAY).path("series").asText())
                .isEqualTo("010567078");
    }

    @Test
    void editsAreReversibleOwnerScopedAndProtectLaterCorrections() throws Exception {
        JsonNode created = json("POST", "/real-estate", input(), owner, 201);
        String path = "/real-estate/" + created.path("id");
        String rows = path + "/valuations";
        LocalDate date = PURCHASE.plusMonths(4);
        LocalDate moved = date.plusMonths(1);
        Auth stranger = register();
        json("GET", rows, null, stranger, 404);
        json("POST", rows, valuation(date, "200000"), stranger, 404);
        json("POST", rows, valuation(PURCHASE.minusDays(1), "100"), owner, 400);
        json("POST", rows, valuation(TODAY.plusDays(1), "100"), owner, 400);
        json("POST", rows, valuation(date, "-1"), owner, 400);
        json("POST", rows, valuation(date, "190000"), owner, 201);
        String previous =
                rows + "/" + date + "?revision=" + get(rows).path("entries").get(0).path("id");
        json("POST", rows, valuation(date, "200000"), owner, 201);
        json("DELETE", previous, null, owner, 400);
        json("PUT", previous, valuation(moved, "0"), owner, 400);
        money(
                json("PUT", rows + "/" + date, valuation(moved, "0"), owner, 200),
                "currentValue",
                "0");
        assertThat(get(rows).path("entries")).hasSize(1);
        Long action =
                jdbc.queryForObject(
                        "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                        Long.class,
                        owner.id());
        json("POST", "/history/" + action + "/undo", null, owner, 200);
        money(get(path), "currentValue", "200000");
        json("POST", "/history/" + action + "/redo", null, owner, 200);
        money(get(path), "currentValue", "0");
        worth(moved.minusDays(1), "250000");
        worth(moved, "0");
        json("POST", rows, valuation(TODAY, "150000"), owner, 201);
        json("PUT", rows + "/" + moved, valuation(TODAY, "1"), owner, 400);
        money(get(path), "currentValue", "150000");
    }

    @Test
    void giftsUseReceivedValueAndUnmatchedLocationsStayManual() throws Exception {
        Map<String, Object> request = input();
        request.put("address", "10115 Berlin, Germany");
        request.put("purchasePrice", "1500");
        request.put("acquisitionType", "GIFT");
        request.put("receivedValue", "340000");
        JsonNode created = json("POST", "/real-estate", request, owner, 201);
        money(created, "currentValue", "340000");
        worth(PURCHASE, "340000");
        String rows = "/real-estate/" + created.path("id") + "/valuations";
        json("GET", rows + "/preview?date=" + TODAY, null, owner, 204);
        json("POST", rows, valuation(TODAY, null), owner, 400);
        assertThat(get(rows).path("entries")).isEmpty();
        money(json("POST", rows, valuation(TODAY, "360000"), owner, 201), "currentValue", "360000");
        money(json("DELETE", rows + "/" + TODAY, null, owner, 200), "currentValue", "340000");
        worth(TODAY, "340000");
    }

    @Test
    void completingALegacyPlanStartsAtCostWithoutASpuriousValuation() throws Exception {
        long cash = account(owner);
        Map<String, Object> property = input();
        property.put("acquisitionType", "PLANNED");
        property.put("purchasePrice", "800");
        property.put("purchaseDate", TODAY.toString());
        JsonNode plan = json("POST", "/real-estate", property, owner, 201);
        long id = plan.path("id").asLong();
        // A pre-upgrade plan had a zero appraisal saved at creation, with the same encryption.
        jdbc.update(
                """
            INSERT INTO real_estate_value_history
                (property_id,user_id,effective_date,recorded_value,currency,currency_id,created_at)
            SELECT id,user_id,purchase_date,current_value,currency,currency_id,created_at
            FROM real_estate_properties WHERE id=?
            """,
                id);
        property.put("acquisitionType", "PURCHASE");
        property.put("purchaseDate", START.toString());
        Map<String, Object> buy =
                data(
                        "operationId",
                        UUID.randomUUID().toString(),
                        "property",
                        property,
                        "plannedPropertyId",
                        id,
                        "accountId",
                        cash,
                        "loanAmount",
                        "0",
                        "downPayment",
                        "800",
                        "route",
                        "DIRECT");
        JsonNode purchase = json("POST", "/real-estate/purchase", buy, owner, 201);
        assertThat(purchase.path("propertyId").asLong()).isEqualTo(id);
        String path = "/real-estate/" + id;
        money(get(path), "currentValue", "800");
        money(get("/assets/" + plan.path("assetId")), "totalValue", "800");
        money(get("/accounts/" + cash), "ownBalance", "200");
        assertThat(get(path + "/valuations").path("entries")).isEmpty();
        worth(START, "1000");
        json("POST", path + "/valuations", valuation(START.plusDays(2), "850"), owner, 201);
        worth(TODAY, "1050");
    }

    @Test
    void planHasNoMarketValueOrWritableHistory() throws Exception {
        Map<String, Object> request = input();
        request.put("acquisitionType", "PLANNED");
        JsonNode plan = json("POST", "/real-estate", request, owner, 201);
        money(plan, "currentValue", "0");
        String rows = "/real-estate/" + plan.path("id") + "/valuations";
        json("GET", rows, null, owner, 400);
        json("POST", rows, valuation(TODAY, "123"), owner, 400);
        worth(TODAY, "0");
    }
}
