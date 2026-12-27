package org.openfinance.service.bank;

import static org.openfinance.service.bank.BankData.hash;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Review;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.entity.Account;
import org.openfinance.entity.BankAccountLink;
import org.openfinance.entity.BankConnection;
import org.openfinance.entity.ImportSession;
import org.openfinance.entity.ImportSession.ImportStatus;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.repository.ImportSessionRepository;
import org.openfinance.service.BankImportReview;
import org.openfinance.service.BankImportReview.Opening;
import org.openfinance.service.bank.BankConnector.Entry;
import org.openfinance.service.bank.BankState.Remote;
import org.openfinance.util.BankReference;
import org.springframework.aot.hint.annotation.RegisterReflectionForBinding;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Stages immutable source identities and a separate, editable import draft in the same transaction.
 */
@Component
@RequiredArgsConstructor
@RegisterReflectionForBinding(Opening.class)
class BankInbox {
    private final ImportSessionRepository sessions;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final BankOpenings openings;

    Map<Long, Long> unconfirmedByAccount(Long userId) {
        Map<Long, Long> counts = new HashMap<>();
        jdbc.query(
                """
                SELECT account_id, COUNT(*) FROM transactions
                WHERE user_id = ? AND bank_review_pending = TRUE AND is_deleted = FALSE
                GROUP BY account_id
                """,
                rs -> {
                    counts.put(rs.getLong(1), rs.getLong(2));
                },
                userId);
        return counts;
    }

    List<Review> pending(Long userId) {
        return jdbc.query(
                """
            SELECT id, account_id, file_name, total_transactions, status FROM import_sessions
            WHERE user_id = ? AND file_format = 'BANK' AND account_id IS NOT NULL
            AND status IN ('PARSED', 'REVIEWING', 'IMPORTING') ORDER BY id
            """,
                (rs, n) ->
                        new Review(
                                rs.getLong("id"),
                                rs.getLong("account_id"),
                                rs.getString("file_name"),
                                rs.getInt("total_transactions"),
                                "IMPORTING".equals(rs.getString("status"))),
                userId);
    }

    record Staged(int count, Long autoAddId) {
        static final Staged EMPTY = new Staged(0, null);
    }

    Staged stage(
            BankConnection connection,
            BankAccountLink link,
            Remote remote,
            Account target,
            List<Entry> entries,
            LocalDate today,
            boolean autoAdd) {
        Long account = link.getAccountId();
        Map<String, Entry> candidates = identify(connection, link, entries, today);
        Opening opening = openings.initial(link, target, remote, candidates.values(), today);
        if (candidates.isEmpty() && (opening == null || remote.balance().signum() == 0))
            return Staged.EMPTY;
        // A failed confirmation rolls back the full bank batch. Its rows can be fetched again.
        jdbc.update(
                """
            DELETE FROM bank_sync_items WHERE account_id=? AND import_session_id IN
              (SELECT id FROM import_sessions WHERE user_id=? AND status='FAILED')
            """,
                account,
                connection.getUserId());
        removeKnown(account, candidates);
        if (candidates.isEmpty() && opening == null) return Staged.EMPTY;
        List<ImportedTransaction> rows = new ArrayList<>();
        candidates.forEach((reference, entry) -> rows.add(row(entry, reference, rows.size() + 1)));
        ImportSession draft = draft(connection, account, remote, today, rows, opening, autoAdd);
        if (rows.isEmpty()) return new Staged(0, autoAdd ? draft.getId() : null);
        jdbc.batchUpdate(
                "INSERT INTO bank_sync_items(account_id,external_reference,import_session_id) VALUES(?,?,?)",
                candidates.keySet(),
                250,
                (statement, reference) -> {
                    statement.setLong(1, account);
                    statement.setString(2, reference);
                    statement.setLong(3, draft.getId());
                });
        return new Staged(rows.size(), autoAdd ? draft.getId() : null);
    }

    Long correction(
            BankConnection connection, BankAccountLink link, Remote remote, Account target) {
        Opening opening = openings.correction(connection, link, target, remote);
        if (opening == null
                || jdbc.update(
                                "UPDATE bank_account_links SET opening_pending=FALSE WHERE id=? AND opening_pending IS NULL",
                                link.getId())
                        != 1) throw new BankSyncException(Code.MAPPING);
        return draft(
                        connection,
                        target.getId(),
                        remote,
                        link.getSyncedThrough(),
                        List.of(),
                        opening,
                        false)
                .getId();
    }

    private ImportSession draft(
            BankConnection connection,
            Long account,
            Remote remote,
            LocalDate today,
            List<ImportedTransaction> rows,
            Opening opening,
            boolean autoAdd) {
        String label =
                switch (connection.getProvider()) {
                    case ENABLE_BANKING -> "Enable Banking";
                    case SOPHTRON -> "Sophtron";
                    case SIMPLEFIN -> "SimpleFIN";
                };
        ImportSession draft =
                BankImportReview.draft(
                        json,
                        connection.getUserId(),
                        account,
                        label + " · " + today,
                        remote.currency(),
                        rows,
                        opening);
        // Reserve only new drafts in the same commit as their bank receipts. A user cannot
        // concurrently edit or confirm them while categorization is running.
        if (autoAdd) {
            draft.setStatus(ImportStatus.IMPORTING);
            draft.setBankPostingUntil(LocalDateTime.now(ZoneOffset.UTC).plusHours(1));
        }
        return sessions.saveAndFlush(draft);
    }

    /** Look up only the candidate IDs. Keep batches under SQLite's bind parameter limit. */
    private void removeKnown(Long account, Map<String, Entry> candidates) {
        List<String> ids = List.copyOf(candidates.keySet());
        for (int offset = 0; offset < ids.size(); offset += 500) {
            List<String> batch = ids.subList(offset, Math.min(offset + 500, ids.size()));
            List<Object> parameters = new ArrayList<>();
            parameters.add(account);
            parameters.addAll(batch);
            String marks = String.join(",", Collections.nCopies(batch.size(), "?"));
            String query =
                    "SELECT external_reference FROM bank_sync_items "
                            + "WHERE account_id=? AND external_reference IN ("
                            + marks
                            + ")";
            jdbc.queryForList(query, String.class, parameters.toArray())
                    .forEach(candidates::remove);
        }
    }

    private Map<String, Entry> identify(
            BankConnection connection, BankAccountLink link, List<Entry> entries, LocalDate today) {
        String scope = hash(connection.getProvider().name(), link.getRemoteKey());
        Map<String, Integer> occurrences = new HashMap<>();
        Map<String, Entry> unique = new LinkedHashMap<>();
        for (Entry entry : entries) {
            if (entry.booked().isBefore(link.getStartDate())
                    || entry.booked().isAfter(today)
                    || entry.amount().signum() == 0) continue;
            if (link.getEarliestDate() == null || entry.booked().isBefore(link.getEarliestDate()))
                link.setEarliestDate(entry.booked());
            String identity;
            if (entry.id() != null && !entry.id().isBlank()) {
                identity = hash("id", entry.id());
            } else {
                // Enable Banking notes are editable. Keep the pre-note identity for older syncs.
                String identityMemo =
                        connection.getProvider() == BankConnection.Provider.ENABLE_BANKING
                                ? null
                                : entry.memo();
                String content =
                        hash(
                                entry.booked().toString(),
                                entry.amount().stripTrailingZeros().toPlainString(),
                                entry.currency(),
                                entry.payee(),
                                entry.description(),
                                identityMemo);
                identity =
                        hash(
                                "row",
                                content,
                                occurrences.merge(content, 1, Integer::sum).toString());
            }
            Entry previous = unique.putIfAbsent(BankReference.of(scope, identity), entry);
            if (previous != null
                    && (previous.amount().compareTo(entry.amount()) != 0
                            || !previous.booked().equals(entry.booked())
                            || !previous.currency().equals(entry.currency())))
                throw new BankSyncException(Code.INVALID_DATA);
        }
        return unique;
    }

    private ImportedTransaction row(Entry entry, String reference, int line) {
        String payee = entry.payee() == null ? entry.description() : entry.payee();
        return ImportedTransaction.builder()
                .lineNumber(line)
                .referenceNumber(reference)
                .authoritativeReference(true)
                .transactionDate(entry.booked())
                .amount(entry.amount())
                .currency(entry.currency())
                .payee(payee)
                .originalPayee(payee)
                .description(entry.description())
                .memo(entry.memo())
                .build();
    }
}
