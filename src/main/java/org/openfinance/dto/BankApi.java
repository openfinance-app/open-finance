package org.openfinance.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PastOrPresent;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankConnection.Provider;

/**
 * Narrow API projections. Remote identifiers and provider credentials never go back to the browser.
 */
public final class BankApi {
    private BankApi() {}

    public record Setup(
            @NotNull Provider provider,
            @Size(max = 128) String clientId,
            @Size(max = 16384) String secret,
            @Size(max = 2) String country,
            @Size(max = 120) String search,
            @Size(max = 255) String institutionId,
            @Size(max = 2048) String redirectUri,
            @Size(max = 512) String username,
            @Size(max = 1024) String password,
            @Size(max = 128) String pin) {
        @Override
        public String toString() {
            return "Setup[redacted]";
        }
    }

    public record Reply(
            @Size(max = 4096) String code,
            @Size(max = 128) String state,
            @Size(max = 12) List<@NotNull @Size(max = 1024) String> answers,
            @Size(max = 64) String error) {
        public Reply(String code, String state, List<String> answers) {
            this(code, state, answers, null);
        }

        @Override
        public String toString() {
            return "Reply[redacted]";
        }
    }

    public record Institution(String id, String name) {}

    // Three separate directories share the same SimpleFIN account protocol.
    public enum Directory {
        ENABLE_BANKING,
        SOPHTRON,
        LUNCH_FLOW,
        BANKSYNC,
        SIMPLEFIN_BRIDGE
    }

    public record Lookup(
            @NotBlank @Size(min = 2, max = 100) String query,
            @Pattern(regexp = "[A-Z]{2}") String country) {
        @Override
        public String toString() {
            return "Lookup[redacted]";
        }
    }

    public record Listing(
            String name, String country, String domain, String region, boolean beta) {}

    public record Discovery(List<Listing> banks, boolean limited) {}

    public enum ChallengeKind {
        QUESTIONS,
        METHOD,
        CODE,
        PHONE,
        CAPTCHA
    }

    public record Challenge(ChallengeKind kind, List<String> prompts) {}

    public record Selection(
            @NotBlank @Size(max = 64) String key,
            Long accountId,
            @Size(max = 255) String name,
            AccountType type,
            @NotNull @PastOrPresent LocalDate since,
            @Positive Long institutionId,
            boolean skipInstitution,
            @Pattern(regexp = "[A-Z]{3}") String confirmedCurrency) {
        public Selection(
                String key,
                Long accountId,
                String name,
                AccountType type,
                LocalDate since,
                Long institutionId,
                boolean skipInstitution) {
            this(key, accountId, name, type, since, institutionId, skipInstitution, null);
        }

        public Selection(
                String key, Long accountId, String name, AccountType type, LocalDate since) {
            this(key, accountId, name, type, since, null, false);
        }
    }

    public record Mapping(
            @NotEmpty @Size(max = 100) List<@NotNull @Valid Selection> accounts, Boolean autoAdd) {
        public Mapping(List<Selection> accounts) {
            this(accounts, null);
        }
    }

    public record Schedule(boolean daily, boolean paused, Boolean autoAdd) {
        public Schedule(boolean daily, boolean paused) {
            this(daily, paused, null);
        }
    }

    public record Confirmation(@NotEmpty @Size(max = 500) List<@NotNull Long> ids) {}

    /** A review edits existing ledger IDs. No provider data or import draft is resubmitted. */
    public record PostedReview(@NotEmpty @Size(max = 500) List<@Valid @NotNull PostedRow> rows) {}

    public record PostedRow(
            @NotNull @Positive Long id,
            @NotNull @Positive Long accountId,
            @NotNull Instant updatedAt,
            boolean confirm,
            @Valid PostedChanges changes) {}

    /** Omitted fields stay unchanged. Empty text and an empty category clear the field. */
    public record PostedChanges(
            @Size(max = 100) String payee,
            @Size(max = 255) String description,
            @Size(max = 1000) String notes,
            @Size(max = 500) String tags,
            @Valid ReviewCategory category,
            @Valid Booking booking) {}

    /** Date, signed amount and allocations are edited together so the splits always balance. */
    public record Booking(
            @NotNull LocalDate date,
            @NotNull @Digits(integer = 26, fraction = 18) BigDecimal amount,
            @NotNull @Size(max = 500) List<@Valid @NotNull ReviewSplit> splits) {}

    public record ReviewSplit(
            @Valid ReviewCategory category,
            @NotNull @Positive @Digits(integer = 26, fraction = 18) BigDecimal amount,
            @Size(max = 255) String description,
            @Size(max = 500) String tags) {}

    public record ReviewCategory(@Positive Long id, @Size(max = 255) String path) {}

    /** A local institution or a proposed user-owned institution for a new account. */
    public record InstitutionMatch(Long id, String name, String country, boolean ambiguous) {}

    public record AccountSync(Instant time, int count, String problem) {}

    public record Account(
            String key,
            String name,
            String currency,
            AccountType type,
            @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal balance,
            // ISO calendar date or instant, depending on the precision supplied by the bank.
            String balanceAt,
            Long accountId,
            LocalDate since,
            LocalDate earliest,
            @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal ledgerBalance,
            @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal difference,
            boolean unavailable,
            boolean canReviewOpening,
            InstitutionMatch institution,
            AccountSync sync,
            boolean currencyConfirmedManually) {}

    public record Connection(
            Long id,
            Provider provider,
            String name,
            boolean daily,
            boolean paused,
            boolean autoAdd,
            Instant lastSync,
            int lastCount,
            String problem,
            Instant validUntil,
            boolean authorizing,
            boolean polling,
            Challenge challenge,
            String syncingAccountKey,
            List<Account> accounts) {}

    public record Review(Long id, Long accountId, String name, int count, boolean importing) {}

    public record Overview(
            boolean configured,
            List<Connection> connections,
            List<Review> reviews,
            Map<Long, Long> unconfirmedByAccount) {}

    public record Result(Long id, String redirectUrl) {}
}
