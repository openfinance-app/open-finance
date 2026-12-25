package org.openfinance.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import org.openfinance.dto.BankApi.ReviewCategory;

/** Suggestions are separate from the booked values. Only missing assignments can be confirmed. */
public final class TransactionReview {
    private TransactionReview() {}

    public enum Reason {
        UNCATEGORIZED,
        MISSING_PAYEE;

        public static Reason fromPath(String path) {
            return switch (path) {
                case "uncategorized" -> UNCATEGORIZED;
                case "missing-payee" -> MISSING_PAYEE;
                default -> throw new IllegalArgumentException("Unknown transaction review");
            };
        }
    }

    public record Entry(
            TransactionResponse transaction,
            String category,
            Long categoryId,
            String payee,
            List<String> validationErrors) {}

    public record Confirmation(@NotEmpty @Size(max = 100) List<@NotNull @Valid Row> rows) {}

    public record Row(
            @NotNull @Positive Long id,
            @NotNull @Positive Long accountId,
            @NotNull Instant updatedAt,
            @Valid ReviewCategory category,
            @Size(max = 100) String payee,
            @Size(max = 500) List<@NotNull @Valid Split> splits) {}

    public record Split(@NotNull @Positive Long id, @NotNull @Valid ReviewCategory category) {}
}
