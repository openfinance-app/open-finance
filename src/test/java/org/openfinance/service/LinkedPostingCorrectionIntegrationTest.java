package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.TestPropertySource;

@TestPropertySource(properties = "application.import.skrooge-json-enabled=true")
class LinkedPostingCorrectionIntegrationTest extends AuditApiTestSupport {
    private static final LocalDate SENT = START.plusDays(3);
    private static final LocalDate RECEIVED = SENT.plusDays(1);

    @MockBean private ExchangeRateService rates;

    @BeforeEach
    void useEuro() {
        when(rates.convert(any(), anyString(), anyString())).thenAnswer(i -> i.getArgument(0));
        when(rates.convert(any(), anyString(), anyString(), any()))
                .thenAnswer(i -> i.getArgument(0));
        when(rates.getExchangeRate(anyString(), anyString(), any())).thenReturn(BigDecimal.ONE);
        jdbc.update("UPDATE users SET base_currency='EUR' WHERE id=?", owner.id());
    }

    private record Pair(long sender, long receiver, long credit, String path) {
        Map<String, Object> edit(int amount) {
            return data(
                    "fromAccountId",
                    sender,
                    "toAccountId",
                    receiver,
                    "amount",
                    amount,
                    "currency",
                    "EUR",
                    "date",
                    SENT.toString(),
                    "description",
                    "From salary",
                    "payee",
                    "Savings",
                    "notes",
                    "Debit note",
                    "tags",
                    List.of("debit"));
        }
    }

    private JsonNode get(String path) throws Exception {
        return json("GET", path, null, owner, 200);
    }

    private JsonNode post(String path, Object body) throws Exception {
        return json("POST", path, body, owner, 201);
    }

    private long lastEdit() {
        return jdbc.queryForObject(
                "SELECT MAX(id) FROM operation_history WHERE user_id = ?", Long.class, owner.id());
    }

    private void reverse(long h, String way) throws Exception {
        json("POST", "/history/" + h + "/" + way, null, owner, 200);
    }

    private record Draw(long source, long recipient, long id, String path, long loan) {}

    private Draw draw() throws Exception {
        long a =
                post(
                                "/accounts",
                                data(
                                        "name",
                                        "Legacy mortgage",
                                        "type",
                                        "OTHER",
                                        "currency",
                                        "EUR",
                                        "initialBalance",
                                        0,
                                        "openingDate",
                                        START))
                        .path("id")
                        .asLong();
        long b = account(owner);
        jdbc.update("UPDATE accounts SET import_source='SKROOGE_JSON' WHERE id=?", a);
        Map<String, Object> body = movement(a, 800, SENT);
        body.putAll(data("type", "TRANSFER", "toAccountId", b));
        JsonNode debit = post("/transactions/transfer", body);
        JsonNode candidate = get("/liabilities/conversion/candidates").get(0);
        long loan =
                post(
                                "/liabilities/conversion",
                                data(
                                        "operationId",
                                        java.util.UUID.randomUUID().toString(),
                                        "accountId",
                                        a,
                                        "sourceRevision",
                                        candidate.path("sourceRevision").asText(),
                                        "fundedPrincipal",
                                        800,
                                        "liability",
                                        data(
                                                "name",
                                                "Mortgage",
                                                "type",
                                                "MORTGAGE",
                                                "currency",
                                                "EUR",
                                                "principal",
                                                1000,
                                                "currentBalance",
                                                800,
                                                "startDate",
                                                START,
                                                "interestRate",
                                                0)))
                        .path("id")
                        .asLong();
        return new Draw(
                a,
                b,
                debit.path("id").asLong(),
                "/transactions/transfers/" + debit.path("transferId").asText(),
                loan);
    }

    private Map<String, Object> choice(JsonNode review, String mode) {
        JsonNode exact = review.path("exactValues");
        assertThat(exact.path("amount").isTextual()).isTrue();
        return data(
                "action",
                mode,
                "amount",
                exact.get("amount"),
                "purchasePrice",
                exact.get("purchasePrice"),
                "loanId",
                review.get("loanId"),
                "balance",
                exact.get("balance"),
                "draw",
                exact.get("draw"));
    }

    private void checkDebt(Draw draw, String balance, String cash) throws Exception {
        money(get("/liabilities/" + draw.loan()), "currentBalance", balance);
        money(get("/accounts/" + draw.source()), "ownBalance", "0");
        money(get("/accounts/" + draw.recipient()), "ownBalance", cash);
        for (LocalDate day : List.of(SENT.minusDays(1), SENT, RECEIVED, LocalDate.now()))
            money(history(day, day).get(0), "netWorth", "1000");
    }

    @Test
    void convertedFundingRequiresReviewAndRebuildsBothSidesOfConversion() throws Exception {
        Draw draw = draw();
        Map<String, Object> update =
                data(
                        "fromAccountId",
                        draw.source(),
                        "toAccountId",
                        draw.recipient(),
                        "date",
                        RECEIVED,
                        "amount",
                        800,
                        "currency",
                        "EUR");
        json("PUT", draw.path(), update, owner, 400);
        update.put("amount", 810);
        json("PUT", draw.path(), update, owner, 400);
        String url = "/transactions/" + draw.id() + "/correction";
        JsonNode review = get(url);
        assertThat(review.path("kind").asText()).isEqualTo("CONVERTED_DRAW");
        money(review, "balance", "800");
        update.put("correction", choice(review, "FINANCING"));
        update.put("amount", 1001);
        json("PUT", draw.path(), update, owner, 400);
        checkDebt(draw, "800", "1800");
        update.put("amount", 810);
        json("PUT", draw.path(), update, owner, 200);
        long edit = lastEdit();
        checkDebt(draw, "810", "1810");
        money(get(url), "draw", "810");
        update.put("amount", 811);
        json("PUT", draw.path(), update, owner, 400);
        reverse(edit, "undo");
        checkDebt(draw, "800", "1800");
        reverse(edit, "redo");
        checkDebt(draw, "810", "1810");
    }

    private JsonNode buyProperty(long a, String route, Integer valuation) throws Exception {
        return post(
                "/real-estate/purchase",
                data(
                        "operationId",
                        java.util.UUID.randomUUID().toString(),
                        "property",
                        data(
                                "name",
                                "Test residence",
                                "address",
                                "Test",
                                "propertyType",
                                "RESIDENTIAL",
                                "purchasePrice",
                                1000,
                                "currentValue",
                                valuation,
                                "purchaseDate",
                                START,
                                "currency",
                                "EUR",
                                "acquisitionType",
                                "PURCHASE",
                                "isActive",
                                true),
                        "newMortgage",
                        data(
                                "name",
                                "Test mortgage",
                                "type",
                                "MORTGAGE",
                                "principal",
                                800,
                                "currentBalance",
                                0,
                                "currency",
                                "EUR",
                                "startDate",
                                START),
                        "loanAmount",
                        800,
                        "downPayment",
                        200,
                        "route",
                        route,
                        "accountId",
                        a));
    }

    private long payment(long a) {
        return jdbc.queryForObject(
                "SELECT id FROM transactions WHERE user_id=? AND account_id=? AND transaction_type='EXPENSE'",
                Long.class,
                owner.id(),
                a);
    }

    @Test
    void theUserCanCorrectThePriceOrTheSingleDirectDrawButMustChoose() throws Exception {
        long a = account(owner);
        JsonNode purchase = buyProperty(a, "DIRECT", null);
        long h = purchase.path("propertyId").asLong(), l = purchase.path("mortgageId").asLong();
        String path = "/transactions/" + payment(a);
        Map<String, Object> edit = movement(a, 250, START);
        edit.put("realEstateId", h);
        json("PUT", path, edit, owner, 400);
        JsonNode preview = get(path + "/correction");
        money(preview, "purchasePrice", "1000");
        money(preview, "draw", "800");
        json("GET", path + "/correction", null, register(), 404);
        edit.put("correction", choice(preview, "FINANCING"));
        json("PUT", path, edit, owner, 200);
        long change = lastEdit();
        money(get("/accounts/" + a), "ownBalance", "750");
        money(get("/liabilities/" + l), "currentBalance", "750");
        money(get("/real-estate/" + h), "purchasePrice", "1000");
        money(get(path + "/correction"), "draw", "750");
        money(history(START, START).get(0), "netWorth", "1000");
        reverse(change, "undo");
        money(get("/liabilities/" + l), "currentBalance", "800");
        money(get("/accounts/" + a), "ownBalance", "800");
        edit.put("correction", choice(preview, "PRICE"));
        json("PUT", path, edit, owner, 200);
        change = lastEdit();
        money(get("/accounts/" + a), "ownBalance", "750");
        money(get("/liabilities/" + l), "currentBalance", "800");
        JsonNode property = get("/real-estate/" + h);
        money(property, "purchasePrice", "1050");
        money(property, "currentValue", "1050");
        money(get("/assets/" + property.path("assetId").asLong()), "purchasePrice", "1050");
        money(history(START, START).get(0), "netWorth", "1000");
        reverse(change, "undo");
        edit.put("correction", choice(preview, "PAYMENT"));
        json("PUT", path, edit, owner, 200);
        money(get("/real-estate/" + h), "currentValue", "1000");
        money(get("/liabilities/" + l), "currentBalance", "800");
        money(history(START, START).get(0), "netWorth", "950");
    }

    @Test
    void accountDepositAndIndependentPropertyAppraisalDoNotMoveWithThePrice() throws Exception {
        long a = account(owner);
        JsonNode purchase = buyProperty(a, "ACCOUNT", 1350);
        long h = purchase.path("propertyId").asLong(), l = purchase.path("mortgageId").asLong();
        String path = "/transactions/" + payment(a);
        Map<String, Object> edit = movement(a, 1050, START);
        edit.put("realEstateId", h);
        JsonNode preview = get(path + "/correction");
        assertThat(preview.hasNonNull("loanId")).isFalse();
        edit.put("correction", choice(preview, "FINANCING"));
        json("PUT", path, edit, owner, 400);
        edit.put("correction", choice(preview, "PRICE"));
        json("PUT", path, edit, owner, 200);
        JsonNode property = get("/real-estate/" + h);
        money(property, "purchasePrice", "1050");
        money(property, "currentValue", "1350");
        money(get("/liabilities/" + l), "currentBalance", "800");
        money(get("/accounts/" + a), "ownBalance", "750");
        money(history(START, START).get(0), "netWorth", "1000");
        money(history(LocalDate.now(), LocalDate.now()).get(0), "netWorth", "1300");
    }

    @Test
    void aSecondPurchasePaymentPreventsAssumingOneOfThemFundsTheDraw() throws Exception {
        long a = account(owner);
        JsonNode purchase = buyProperty(a, "DIRECT", null);
        long h = purchase.path("propertyId").asLong();
        String path = "/transactions/" + payment(a);
        JsonNode prior = get(path + "/correction");
        money(prior, "draw", "800");
        Map<String, Object> other = movement(a, 200, SENT);
        other.put("realEstateId", h);
        post("/transactions", other);
        JsonNode review = get(path + "/correction");
        assertThat(review.hasNonNull("loanId")).isFalse();
        money(review, "purchasePrice", "1000");
        Map<String, Object> edit = movement(a, 250, START);
        edit.put("realEstateId", h);
        edit.put("correction", choice(prior, "FINANCING"));
        json("PUT", path, edit, owner, 400);
        money(get("/accounts/" + a), "ownBalance", "600");
        money(get("/liabilities/" + purchase.path("mortgageId").asLong()), "currentBalance", "800");
    }

    @Test
    void staleReviewAndDrawsBeyondTheAgreedAmountAreRejected() throws Exception {
        long a = account(owner);
        JsonNode purchase = buyProperty(a, "DIRECT", null);
        long h = purchase.path("propertyId").asLong(), l = purchase.path("mortgageId").asLong();
        String path = "/transactions/" + payment(a);
        Map<String, Object> edit = movement(a, 190, START);
        edit.put("realEstateId", h);
        edit.put("correction", choice(get(path + "/correction"), "FINANCING"));
        json("PUT", path, edit, owner, 400);
        Map<String, Object> payment = movement(a, 100, SENT);
        payment.putAll(data("liabilityId", l, "movementType", "REPAYMENT", "principalAmount", 100));
        post("/transactions", payment);
        edit.put("amount", 250);
        json("PUT", path, edit, owner, 400);
        JsonNode fresh = get(path + "/correction");
        money(fresh, "balance", "700");
        edit.put("correction", choice(fresh, "FINANCING"));
        edit.put("amount", 950);
        json("PUT", path, edit, owner, 400);
        edit.put("amount", 250);
        json("PUT", path, edit, owner, 200);
        money(get("/liabilities/" + l), "currentBalance", "650");
        money(get("/accounts/" + a), "ownBalance", "650");
        money(history(START, START).get(0), "netWorth", "1000");
        money(history(SENT, SENT).get(0), "netWorth", "1000");
    }

    @Test
    void physicalPurchaseCorrectionRespectsQuantityAndExplicitAppraisals() throws Exception {
        long a = account(owner);
        long item =
                post(
                                "/assets/purchase",
                                data(
                                        "operationId",
                                        java.util.UUID.randomUUID().toString(),
                                        "accountId",
                                        a,
                                        "asset",
                                        data(
                                                "name",
                                                "Two bikes",
                                                "type",
                                                "VEHICLE",
                                                "quantity",
                                                2,
                                                "purchasePrice",
                                                150,
                                                "currency",
                                                "EUR",
                                                "purchaseDate",
                                                START,
                                                "acquisitionType",
                                                "PURCHASE")))
                        .path("assetId")
                        .asLong();
        post(
                "/assets/" + item + "/valuations",
                data("effectiveDate", SENT.toString(), "valuationMode", "MANUAL", "value", 280));
        String path = "/transactions/" + payment(a);
        JsonNode preview = get(path + "/correction");
        money(preview, "purchasePrice", "300");
        Map<String, Object> edit = movement(a, 400, START);
        edit.put("assetId", item);
        edit.put("correction", choice(preview, "FINANCING"));
        json("PUT", path, edit, owner, 400);
        edit.put("correction", choice(preview, "PRICE"));
        json("PUT", path, edit, owner, 200);
        money(get("/accounts/" + a), "ownBalance", "600");
        money(get("/assets/" + item), "purchasePrice", "200");
        money(get("/assets/" + item), "totalValue", "280");
        money(history(SENT, SENT).get(0), "netWorth", "880");
        money(history(START, START).get(0), "netWorth", "1000");
        edit.put("amount", 500);
        json("PUT", path, edit, owner, 400);
        money(get("/accounts/" + a), "ownBalance", "600");
    }

    private Pair nextDayTransfer() throws Exception {
        long a = account(owner), b = account(owner);
        Map<String, Object> body = movement(a, 100, SENT);
        body.putAll(
                data(
                        "type",
                        "TRANSFER",
                        "toAccountId",
                        b,
                        "description",
                        "From salary",
                        "payee",
                        "Savings",
                        "notes",
                        "Debit note",
                        "tags",
                        List.of("debit")));
        JsonNode source = json("POST", "/transactions/transfer", body, owner, 201);
        long credit =
                jdbc.queryForObject(
                        "SELECT id FROM transactions WHERE account_id=? AND transaction_type='INCOME'",
                        Long.class,
                        b);
        jdbc.update(
                "UPDATE transactions SET transaction_date=? WHERE id=?",
                RECEIVED.toString(),
                credit);
        return new Pair(
                a, b, credit, "/transactions/transfers/" + source.path("transferId").asText());
    }

    @Test
    void amountChangePreservesNextDayReceiptAndSeparateStatementFields() throws Exception {
        Pair pair = nextDayTransfer();
        String path = "/transactions/" + pair.credit();
        JsonNode separate =
                json(
                        "PATCH",
                        path + "/metadata",
                        data(
                                "payee",
                                "Deposit",
                                "notes",
                                "Credit note",
                                "description",
                                "Receipt",
                                "tags",
                                "credit",
                                "paymentMethod",
                                "CASH"),
                        owner,
                        200);
        Map<String, Object> edit = pair.edit(101);
        edit.put("paymentMethod", null);
        JsonNode saved = json("PUT", pair.path(), edit, owner, 200);
        JsonNode after = json("GET", path, null, owner, 200);
        for (String field :
                List.of(
                        "date",
                        "payee",
                        "payeeId",
                        "notes",
                        "description",
                        "tags",
                        "paymentMethod")) {
            assertThat(after.path(field)).as(field).isEqualTo(separate.path(field));
        }
        assertThat(saved.path("transferDate").asText()).isEqualTo(RECEIVED.toString());
        money(after, "amount", "101");
        money(history(SENT, SENT).get(0), "netWorth", "1899");
        money(history(RECEIVED, RECEIVED).get(0), "netWorth", "2000");
        edit.put("receiptDate", SENT.toString());
        json("PUT", pair.path(), edit, owner, 200);
        money(history(SENT, SENT).get(0), "netWorth", "2000");
    }

    @Test
    void deletingFromLaterStatementInvalidatesEarlierSnapshot() throws Exception {
        Pair pair = nextDayTransfer();
        money(history(SENT, SENT).get(0), "netWorth", "1900");
        assertThat(savedSnapshotsOn(SENT)).isOne();
        json("DELETE", "/transactions/" + pair.credit(), null, owner, 204);
        assertThat(savedSnapshotsOn(SENT)).isZero();
        money(history(SENT, SENT).get(0), "netWorth", "2000");
    }

    private Integer savedSnapshotsOn(LocalDate date) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM net_worth WHERE user_id=? AND snapshot_date=?",
                Integer.class,
                owner.id(),
                date.toString());
    }

    @Test
    void theBookedCurrencyCanRoundInterestWithoutChangingForeignPrincipal() throws Exception {
        long a = account(owner);
        long l =
                json(
                                "POST",
                                "/liabilities",
                                data(
                                        "name",
                                        "Test loan",
                                        "type",
                                        "PERSONAL_LOAN",
                                        "principal",
                                        1000,
                                        "currentBalance",
                                        1000,
                                        "currency",
                                        "USD",
                                        "startDate",
                                        START.toString(),
                                        "interestRate",
                                        0),
                                owner,
                                201)
                        .path("id")
                        .asLong();
        Map<String, Object> p = movement(a, 100, SENT);
        p.putAll(
                data(
                        "amount",
                        "91.23",
                        "originalAmount",
                        100,
                        "originalCurrency",
                        "USD",
                        "conversionRate",
                        "0.9123",
                        "liabilityId",
                        l,
                        "movementType",
                        "REPAYMENT",
                        "principalAmount",
                        70,
                        "splits",
                        List.of(
                                data("amount", "63.86", "loanComponent", "PRINCIPAL"),
                                data("amount", "27.37", "loanComponent", "INTEREST"))));
        money(json("POST", "/transactions", p, owner, 201), "principalAmount", "70");
        p.put("principalAmount", 71);
        json("POST", "/transactions", p, owner, 400);
        money(json("GET", "/liabilities/" + l, null, owner, 200), "currentBalance", "930");
    }

    @Test
    void explicitPrincipalCannotContradictPaymentSplits() throws Exception {
        long a = account(owner), l = loan(START);
        Map<String, Object> p = movement(a, 140, SENT);
        p.putAll(
                data(
                        "liabilityId",
                        l,
                        "movementType",
                        "REPAYMENT",
                        "principalAmount",
                        80,
                        "splits",
                        List.of(
                                data("amount", 120, "loanComponent", "PRINCIPAL"),
                                data("amount", 20, "loanComponent", "INTEREST"))));
        json("POST", "/transactions", p, owner, 400);
        money(json("GET", "/accounts/" + a, null, owner, 200), "ownBalance", "1000");
        p.remove("principalAmount");
        long id = json("POST", "/transactions", p, owner, 201).path("id").asLong();
        p.put("principalAmount", 80);
        json("PUT", "/transactions/" + id, p, owner, 400);
        money(json("GET", "/liabilities/" + l, null, owner, 200), "currentBalance", "880");
    }
}
