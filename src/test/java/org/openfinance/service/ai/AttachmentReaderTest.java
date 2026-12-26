package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.AttachmentSummary;
import org.openfinance.entity.Account;
import org.openfinance.entity.EntityType;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.AttachmentRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.RecurringTransactionRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.service.AttachmentService;
import org.openfinance.service.TransactionEditService;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.data.domain.PageRequest;

@ExtendWith(MockitoExtension.class)
@DisplayName("Private attachment lookup boundaries")
class AttachmentReaderTest {
    private final ObjectMapper json = new ObjectMapper();
    @Mock private AttachmentRepository files;
    @Mock private AttachmentService attachments;
    @Mock private AccountRepository accounts;
    @Mock private TransactionRepository transactions;
    @Mock private RecurringTransactionRepository recurring;
    @Mock private AssetRepository assets;
    @Mock private LiabilityRepository liabilities;
    @Mock private RealEstateRepository properties;
    @Mock private AIProvider provider;
    @Mock private AIRequestLimits limits;
    @Mock private TransactionEditService edits;
    @InjectMocks private AttachmentReader reader;

    @ParameterizedTest
    @CsvSource({
        "TRANSACTION,transactions,transaction",
        "ACCOUNT,accounts,account",
        "RECURRING_TRANSACTION,recurring_bills,bill",
        "ASSET,holdings,holding",
        "LIABILITY,holdings,loanTerms",
        "REAL_ESTATE,property_portfolio,property"
    })
    void listsMetadataOnlyForOwnedRecordsSeenInThisTurn(EntityType type, String tool, String kind)
            throws Exception {
        JsonNode args = json.createObjectNode().put("entityType", type.name()).put("entityId", 42);
        LedgerQuery query = LedgerQuery.toolCall(tool, null, json);
        ConversationLedger result =
                LedgerRows.records("seen", List.of(LedgerRows.row(kind, "id", 42L)));
        AssistantActions actions = new AssistantActions(edits, reader);
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        actions.execute(
                                "read_attachments",
                                args,
                                1L,
                                Locale.ENGLISH,
                                Map.of(),
                                Long.MAX_VALUE));
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        actions.execute(
                                "read_attachments",
                                args,
                                2L,
                                Locale.ENGLISH,
                                Map.of(query, result),
                                Long.MAX_VALUE));
        verifyNoInteractions(files, attachments, provider);
        switch (type) {
            case TRANSACTION -> when(transactions.existsByIdAndUserId(42L, 1L)).thenReturn(true);
            case ACCOUNT -> when(accounts.findByIdAndUserId(42L, 1L))
                    .thenReturn(Optional.of(Account.builder().id(42L).userId(1L).build()));
            case RECURRING_TRANSACTION -> when(recurring.existsByIdAndUserId(42L, 1L))
                    .thenReturn(true);
            case ASSET -> when(assets.existsByIdAndUserId(42L, 1L)).thenReturn(true);
            case LIABILITY -> when(liabilities.existsByIdAndUserId(42L, 1L)).thenReturn(true);
            case REAL_ESTATE -> when(properties.existsByIdAndUserId(42L, 1L)).thenReturn(true);
            default -> throw new AssertionError(type);
        }
        when(files.summaries(1L, type, 42L, null, PageRequest.of(0, 10)))
                .thenReturn(
                        List.of(
                                new AttachmentSummary(
                                        15L, "invoice.txt", "text/plain", 10L, "Invoice")));
        assertThat(
                        actions.execute(
                                        "read_attachments",
                                        args,
                                        1L,
                                        Locale.ENGLISH,
                                        Map.of(query, result),
                                        Long.MAX_VALUE)
                                .output())
                .contains("invoice.txt", "\"attachmentId\":15");
        verifyNoInteractions(attachments, provider);
    }

    @Test
    void rejectsUnseenTransactionsAndMismatchedRecordTypes() throws Exception {
        JsonNode args = json.createObjectNode().put("transactionId", 42).put("notes", "wrong");
        LedgerQuery query = LedgerQuery.toolCall("accounts", null, json);
        ConversationLedger result =
                LedgerRows.records("seen", List.of(LedgerRows.row("account", "id", 42L)));
        AssistantActions actions = new AssistantActions(edits, reader);
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        actions.execute(
                                "edit_transaction",
                                args,
                                1L,
                                Locale.ENGLISH,
                                Map.of(query, result),
                                Long.MAX_VALUE));
        verifyNoInteractions(edits);
    }

    @Test
    void limitsLongTextAndReturnsAnOffsetForTheNextExcerpt() throws Exception {
        String data = "é".repeat(499) + "🧾" + "é".repeat(5498) + "🚢receipt #72";
        byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
        when(transactions.existsByIdAndUserId(3L, 1L)).thenReturn(true);
        when(files.summaries(1L, EntityType.TRANSACTION, 3L, 12L, PageRequest.of(0, 1)))
                .thenReturn(
                        List.of(
                                new AttachmentSummary(
                                        12L,
                                        "receipt.txt",
                                        "text/plain",
                                        (long) bytes.length,
                                        null)));
        when(attachments.downloadAttachment(12L, 1L)).thenReturn(new ByteArrayResource(bytes));
        String first = excerpt(0);
        assertThat(first).contains("\"nextOffset\":5999").doesNotContain("receipt #72");
        assertThat(
                        json.readTree(first.lines().skip(3).findFirst().orElseThrow())
                                .path("text")
                                .asText())
                .startsWith("🧾");
        String second = excerpt(5999);
        assertThat(second).doesNotContain("nextOffset");
        assertThat(
                        json.readTree(second.lines().skip(2).findFirst().orElseThrow())
                                .path("text")
                                .asText())
                .isEqualTo("🚢receipt #72");
        assertThrows(IOException.class, () -> excerpt(6000));
        assertThrows(IOException.class, () -> excerpt(data.length()));
        verifyNoInteractions(provider);
    }

    private String excerpt(int offset) throws IOException {
        return reader.read(
                1L, new AttachmentQuery(EntityType.TRANSACTION, 3, 12L, 1, offset), Long.MAX_VALUE);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "\"userId\":2",
                "\"attachmentId\":-1",
                "\"page\":0",
                "\"offset\":12",
                "\"attachmentId\":1.5"
            })
    void rejectsInvalidArguments(String field) throws Exception {
        JsonNode args =
                json.readTree("{\"entityType\":\"TRANSACTION\",\"entityId\":3," + field + "}");
        assertThrows(IllegalArgumentException.class, () -> AttachmentQuery.parse(args));
    }
}
