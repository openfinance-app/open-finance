package org.openfinance.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import org.hibernate.validator.constraints.UniqueElements;

/** The original values come from the server. A reviewer only submits suggestion IDs. */
public record TransactionEdit(Long id, Long transactionId, boolean stale, List<Change> changes) {
    public record Change(String field, String before, String after) {}

    public record Selection(
            @NotEmpty @Size(max = 100) @UniqueElements List<@NotNull @Positive Long> ids) {}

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
