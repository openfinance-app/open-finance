package org.openfinance.service.bank;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Collection;
import lombok.RequiredArgsConstructor;
import org.openfinance.entity.Account;
import org.openfinance.entity.BankAccountLink;
import org.openfinance.entity.BankConnection;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.service.BankImportReview.Opening;
import org.openfinance.service.bank.BankConnector.Entry;
import org.openfinance.service.bank.BankState.Remote;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Reconstruct the position immediately before the first day of a complete bank window. */
@Component
@RequiredArgsConstructor
class BankOpenings {
    private final TransactionRepository transactions;
    private final JdbcTemplate jdbc;

    Opening initial(
            BankAccountLink link,
            Account target,
            Remote bank,
            Collection<Entry> entries,
            LocalDate today) {
        if (!Boolean.TRUE.equals(link.getOpeningPending())
                || link.getSyncedThrough() != null
                || !eligible(link, target, bank)
                || target.getBalance().signum() != 0
                || transactions.countByAccountId(target.getId()) != 0) return null;
        BigDecimal net = BigDecimal.ZERO;
        LocalDate latest = link.getStartDate();
        for (Entry entry : entries) {
            if (!bank.currency().equals(entry.currency())) return null;
            net = net.add(entry.amount());
            if (entry.booked().isAfter(latest)) latest = entry.booked();
        }
        return estimate(link, bank, net, latest, today, 0);
    }

    private boolean eligible(BankAccountLink link, Account target, Remote bank) {
        return bank.balance() != null
                && !bank.availableOnly()
                && target.getOpeningBalance().signum() == 0
                && link.getStartDate().equals(target.getOpeningDate());
    }

    private Opening estimate(
            BankAccountLink link,
            Remote bank,
            BigDecimal net,
            LocalDate latest,
            LocalDate through,
            long priorCount) {
        Instant at = bank.balanceAt();
        LocalDate date = bank.balanceDate();
        if (date != null && (date.isBefore(latest) || date.isAfter(through))) return null;
        // A provider can label the end of the last booked day with the next UTC midnight.
        if (at != null
                && (at.isBefore(latest.atStartOfDay().toInstant(ZoneOffset.UTC))
                        || at.isAfter(
                                through.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC))))
            return null;
        BigDecimal opening = bank.balance().subtract(net);
        if (opening.precision() - opening.scale() > 26) return null;
        return new Opening(
                link.getStartDate().toString(),
                bank.balance().toPlainString(),
                bank.reportedAt(),
                net.toPlainString(),
                opening.toPlainString(),
                priorCount);
    }

    /**
     * Old links did not record whether the ledger was created by sync. Only offer an explicit
     * correction for one fully approved bank batch, with no other history or missing receipts.
     * Never create a draft for one of these accounts during a regular sync.
     */
    Opening correction(
            BankConnection connection, BankAccountLink link, Account target, Remote bank) {
        if (link.getOpeningPending() != null
                || connection.getProblem() != null
                || link.getSyncedThrough() == null
                || !eligible(link, target, bank)
                || bank.balance().compareTo(target.getBalance()) == 0) return null;
        long count = transactions.countByAccountId(target.getId());
        if (count == 0) return null;
        return jdbc.query(
                """
                SELECT MAX(t.transaction_date) FROM import_sessions s
                JOIN transactions t ON t.import_session_id = s.id AND t.account_id = s.account_id
                WHERE s.user_id = ? AND s.account_id = ? AND s.file_format = 'BANK'
                  AND s.status = 'COMPLETED' AND s.imported_count = ? AND s.skipped_count = 0
                  AND s.error_count = 0 AND t.is_deleted = FALSE AND t.currency = ?
                  AND NOT EXISTS (SELECT 1 FROM import_sessions other WHERE other.account_id = s.account_id
                    AND other.file_format = 'BANK' AND other.id <> s.id)
                  AND (SELECT COUNT(*) FROM bank_sync_items b WHERE b.import_session_id = s.id) = ?
                HAVING COUNT(*) = ?
                """,
                rs ->
                        rs.next()
                                ? estimate(
                                        link,
                                        bank,
                                        target.getBalance(),
                                        LocalDate.parse(rs.getString(1)),
                                        link.getSyncedThrough(),
                                        count)
                                : null,
                connection.getUserId(),
                target.getId(),
                count,
                bank.currency(),
                count,
                count);
    }
}
