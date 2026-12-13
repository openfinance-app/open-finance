package org.openfinance.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.entity.Account;
import org.openfinance.entity.ImportSession;
import org.openfinance.entity.ImportSession.ImportStatus;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.util.BankReference;

/** Bank reviews share file import rules, duplicate checks, editing and atomic confirmation. */
public final class BankImportReview {
    public static final String FORMAT = "BANK";

    private BankImportReview() {}

    /**
     * Frozen before rules, review edits or later syncs. Decimal strings survive JSON in browsers.
     */
    public record Opening(
            String date,
            String reported,
            String reportedAt,
            String net,
            String estimate,
            long priorCount) {}

    public static ImportSession draft(
            ObjectMapper mapper,
            Long userId,
            Long accountId,
            String name,
            String currency,
            List<ImportedTransaction> rows,
            Opening opening) {
        String metadata =
                serialize(
                        mapper,
                        rows,
                        currency,
                        opening == null ? Map.of() : Map.of("bankOpening", opening));
        return ImportSession.builder()
                .userId(userId)
                .accountId(accountId)
                .uploadId(UUID.randomUUID().toString())
                .fileName(name)
                .fileFormat(FORMAT)
                .status(ImportStatus.PARSED)
                .totalTransactions(rows.size())
                .metadata(metadata)
                .build();
    }

    static String serialize(
            ObjectMapper mapper,
            List<ImportedTransaction> rows,
            String currency,
            Map<String, Object> options) {
        try {
            return new ImportSessionMetadata(mapper)
                    .writeTransactions(rows, null, currency, options);
        } catch (JsonProcessingException e) {
            throw new BankSyncException(Code.INVALID_DATA);
        }
    }

    static void saveOpeningChoice(Map<String, Object> metadata, String amount) {
        if (amount == null) return;
        if (!metadata.containsKey("bankOpening")) throw new BankSyncException(Code.INVALID_DATA);
        metadata.put("bankOpeningBalance", amount);
    }

    static LocalDate prepareAccount(
            ImportSession session,
            Account account,
            ObjectMapper mapper,
            TransactionRepository transactions) {
        if (!FORMAT.equals(session.getFileFormat())) return null;
        requireTarget(session, account.getId());
        Map<String, Object> metadata =
                new ImportSessionMetadata(mapper).readMetadataMap(session.getMetadata());
        Object originalCurrency = metadata.get("fileCurrency");
        if (account.getDeletedDate() != null
                || !Boolean.TRUE.equals(account.getIsActive())
                || !account.getType().supportsBankSync()
                || !Objects.equals(account.getCurrency(), originalCurrency))
            throw new BankSyncException(Code.MAPPING);
        if (metadata.get("bankOpening") == null) return null;
        Opening opening = mapper.convertValue(metadata.get("bankOpening"), Opening.class);
        return applyOpening(
                opening, account, (String) metadata.get("bankOpeningBalance"), transactions);
    }

    /**
     * Apply only on approval, inside the same transaction as the rows and balance recalculation.
     */
    private static LocalDate applyOpening(
            Opening opening, Account account, String choice, TransactionRepository transactions) {
        BigDecimal value = new BigDecimal(choice == null ? opening.estimate() : choice);
        if (value.signum() == 0) return null;
        LocalDate date = LocalDate.parse(opening.date());
        BigDecimal expected =
                opening.priorCount() > 0 ? new BigDecimal(opening.net()) : BigDecimal.ZERO;
        if (!date.equals(account.getOpeningDate())
                || account.getOpeningBalance().signum() != 0
                || account.getBalance().compareTo(expected) != 0
                || transactions.countByAccountId(account.getId()) != opening.priorCount())
            throw new BankSyncException(Code.MAPPING);
        account.setOpeningBalance(value);
        return date;
    }

    /** Confirmation is atomic. Keep the saved review when the asynchronous worker rolls back. */
    static void retry(ImportSession session) {
        session.setStatus(ImportStatus.REVIEWING);
        session.setConfirmationStarted(false);
        session.setErrorMessage("BANK_RETRY");
        session.setCompletedAt(null);
    }

    static void requireTarget(ImportSession session, Long target) {
        if (FORMAT.equals(session.getFileFormat())
                && (session.getAccountId() == null
                        || target != null && !session.getAccountId().equals(target)))
            throw new BankSyncException(Code.MAPPING);
    }

    static void requireReserved(ImportSession session) {
        if (!FORMAT.equals(session.getFileFormat())
                || session.getStatus() != ImportStatus.IMPORTING
                || session.getBankPostingUntil() == null)
            throw new BankSyncException(Code.INVALID_DATA);
        requireTarget(session, null);
    }

    static void validateAutomatic(
            ImportSession session, List<ImportedTransaction> rows, ObjectMapper mapper) {
        if (rows.size() != session.getTotalTransactions())
            throw new BankSyncException(Code.INVALID_DATA);
        validate(session, rows, mapper);
    }

    /**
     * The review can remove rows and edit ledger fields, but cannot move a bank ID to another row.
     */
    static void validate(
            ImportSession session, List<ImportedTransaction> rows, ObjectMapper mapper) {
        if (!FORMAT.equals(session.getFileFormat())) return;
        requireTarget(session, null);
        Map<Integer, ImportedTransaction> source = new HashMap<>();
        new ImportSessionMetadata(mapper)
                .deserializeTransactions(session.getMetadata())
                .forEach(row -> source.put(row.getLineNumber(), row));
        for (ImportedTransaction row : rows) {
            ImportedTransaction original = source.remove(row.getLineNumber());
            if (original == null
                    || !BankReference.isBank(row.getReferenceNumber())
                    || !row.getReferenceNumber().equals(original.getReferenceNumber())
                    || row.getTransactionDate() == null
                    || row.getAmount() == null
                    || row.getAmount().signum() == 0
                    || !Objects.equals(row.getCurrency(), original.getCurrency())
                    || row.isOpeningBalance()
                    || row.getAccountName() != null
                    || row.getAccountNumber() != null
                    || row.getSourceAccountId() != null
                    || row.isTransfer()
                    || row.getInvestmentUnitId() != null
                    || row.getInvestmentQuantity() != null)
                throw new BankSyncException(Code.INVALID_DATA);
            row.setAuthoritativeReference(true);
            row.setOriginalPayee(original.getOriginalPayee());
        }
    }
}
