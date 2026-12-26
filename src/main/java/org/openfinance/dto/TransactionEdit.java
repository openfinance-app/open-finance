package org.openfinance.dto;

import java.time.LocalDate;
import java.util.List;

/** The original values come from the server. A reviewer only submits the ID of the edit. */
public record TransactionEdit(Long id, Long transactionId, boolean stale, List<Change> changes) {
    public record Change(String field, String before, String after) {}

    /** A read-only comparison. The server rechecks the exact posting and category on consent. */
    public record Preview(
            Long transactionId,
            String description,
            LocalDate date,
            String amount,
            String currency,
            Long categoryId,
            String updatedAt,
            List<Change> changes) {}
}
