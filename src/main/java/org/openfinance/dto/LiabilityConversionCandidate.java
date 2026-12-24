package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public record LiabilityConversionCandidate(
        Long accountId,
        String name,
        String currency,
        BigDecimal outstandingBalance,
        LocalDate startDate,
        int transactionCount,
        String sourceRevision,
        Settlement settlement) {

    /** A closed loan whose original ledger accounts for all principal, including adjustments. */
    public record Settlement(
            BigDecimal fundedPrincipal,
            LocalDate paidOffDate,
            BigDecimal totalPaid,
            BigDecimal interestPaid,
            BigDecimal interestCredit,
            List<Repayment> repayments) {}

    public record Repayment(
            Long transactionId,
            Long transferTransactionId,
            LocalDate date,
            BigDecimal amount,
            BigDecimal principal,
            BigDecimal interest) {}
}
