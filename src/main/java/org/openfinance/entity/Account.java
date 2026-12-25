package org.openfinance.entity;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.ToString;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.openfinance.converter.EncryptedBigDecimalConverter;
import org.openfinance.converter.EncryptedStringConverter;
import org.openfinance.util.ReportingClock;

/**
 * Entity representing a financial account in the Open-Finance system.
 *
 * <p>Accounts are containers for financial assets and liabilities. Each account belongs to a single
 * user and tracks balance, transactions, and metadata.
 *
 * <p>Requirement REQ-2.2: Account Management - Users can create and manage different types of
 * financial accounts (checking, savings, credit cards, investments, cash).
 *
 * <p><strong>Security Note:</strong> The {@code name} and {@code description} fields will be
 * encrypted by the AccountService before persisting to the database to protect sensitive financial
 * information. The database stores only encrypted values.
 */
@Entity
@Table(
        name = "accounts",
        indexes = {
            @Index(name = "idx_account_user_id", columnList = "user_id"),
            @Index(name = "idx_account_type", columnList = "account_type"),
            @Index(name = "idx_account_is_active", columnList = "is_active")
        })
@Data
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor
public class Account {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /**
     * Reject stale persistence-context writes even when an outer caller read before the owner lock.
     */
    @jakarta.persistence.Version
    @Column(name = "version", nullable = false)
    private long version;

    /**
     * The user who owns this account. Requirement REQ-2.2.1: Each account belongs to a single user
     */
    @NotNull(message = "{account.userId.notnull}")
    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** Relationship to the User entity. Lazy-loaded to optimize performance. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "user_id", insertable = false, updatable = false)
    @ToString.Exclude
    private User user;

    /**
     * Account number for matching during transaction import.
     *
     * <p>This field stores the official account number (e.g., checking account number, IBAN, or
     * other identifier) assigned by the financial institution. It is used to automatically match
     * imported transactions to the correct account.
     *
     * <p>Requirement: Account Number field for transaction import matching
     */
    @Column(name = "account_number", length = 512)
    @Convert(converter = EncryptedStringConverter.class)
    private String accountNumber;

    /**
     * Name of the account (e.g., "Chase Checking", "401k Retirement").
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database. The
     * AccountService handles encryption/decryption transparently. Requirement REQ-2.2.2: Account
     * must have a descriptive name
     */
    @NotNull(message = "{account.name.notnull}")
    // Match database column length to avoid validation/DB mismatches when
    // encryption
    @Size(min = 1, max = 500, message = "{account.name.size}")
    @Column(name = "name", nullable = false, length = 500) // Extra length for encrypted data
    @Convert(converter = EncryptedStringConverter.class)
    private String name;

    /**
     * Type of account (CHECKING, SAVINGS, LOCKED_SAVINGS, CREDIT_CARD, INVESTMENT, CASH, OTHER).
     * Requirement REQ-2.2.2: Account type categorization
     */
    @NotNull(message = "{account.type.notnull}")
    @Enumerated(EnumType.STRING)
    @Column(name = "account_type", nullable = false, length = 20)
    private AccountType type;

    /**
     * Optional relationship to an institution (bank, investment platform, etc.). Requirement
     * REQ-2.6.1.3: Predefined Financial Institutions
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "institution_id")
    @ToString.Exclude
    private Institution institution;

    /**
     * Currency code in ISO 4217 format (e.g., USD, EUR, GBP). Requirement REQ-2.7: Multi-currency
     * support
     */
    @NotNull(message = "{account.currency.notnull}")
    @Size(min = 3, max = 10, message = "{account.currency.size}")
    @Column(name = "currency", nullable = false, length = 10)
    private String currency;

    /**
     * Current balance of the account.
     *
     * <p>Balance is calculated from transactions and stored for performance. Must be kept in sync
     * with transaction totals.
     *
     * <p>Stored with precision 19, scale 4 to handle large amounts and fractional currencies.
     *
     * <p>Note: Balances may be negative for liability accounts (e.g., credit cards). Business rules
     * for permitted ranges should be enforced in the service layer. Requirement REQ-2.2.5: Account
     * balance calculation
     */
    @NotNull(message = "{account.balance.notnull}")
    @Column(name = "balance", nullable = false, length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    @Builder.Default
    private BigDecimal balance = BigDecimal.ZERO;

    /**
     * Opening balance of the account when it was created.
     *
     * <p>This is the initial balance that was set when the account was created. Used for
     * calculating balance history from the account's opening date.
     *
     * <p>Requirement REQ-2.6.1.2: Account Balance Tracking - Historical snapshots
     */
    @NotNull(message = "{account.openingBalance.notnull}")
    @Column(name = "opening_balance", nullable = false, length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    @Builder.Default
    private BigDecimal openingBalance = BigDecimal.ZERO;

    /**
     * Date when the account was opened.
     *
     * <p>Used as the starting point for balance history calculation.
     *
     * <p>Requirement REQ-2.6.1.2: Account Balance Tracking - Historical snapshots
     */
    @NotNull(message = "{account.openingDate.notnull}")
    @Column(name = "opening_date", nullable = false)
    @Builder.Default
    private java.time.LocalDate openingDate = ReportingClock.today();

    /**
     * Optional description of the account (e.g., institution details, account purpose).
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database. The
     * AccountService handles encryption/decryption transparently.
     */
    @Column(name = "description", length = 1000) // Extra length for encrypted data
    @Convert(converter = EncryptedStringConverter.class)
    private String description;

    /**
     * Whether the account is open. Closed accounts retain their cash, holdings and debt in net
     * worth. Deletion is recorded separately by {@link #deletedDate}.
     *
     * <p>Requirement REQ-2.2.4: Soft delete for accounts
     */
    @NotNull(message = "{account.isActive.notnull}")
    @Column(name = "is_active", nullable = false)
    @Builder.Default
    private Boolean isActive = true;

    /**
     * Date from which to omit this account. Corrections take effect on opening, closures leave it
     * null.
     */
    @Column(name = "deleted_date")
    private java.time.LocalDate deletedDate;

    @Column(name = "import_source", length = 30)
    private String importSource;

    /** The debt now belongs to a managed liability; the original ledger remains historical. */
    @Column(name = "liability_converted_at")
    private java.time.LocalDate liabilityConvertedAt;

    /** Frozen ledger endpoint used when reconstructing dates before the debt cutover. */
    @Column(name = "liability_transferred_balance", length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal liabilityTransferredBalance;

    /** Cash and linked financial holdings together form the value of these accounts. */
    public boolean holdsInvestments() {
        return type == AccountType.INVESTMENT || type == AccountType.LOCKED_SAVINGS;
    }

    public void requireEditableLedger() {
        if (liabilityConvertedAt != null) {
            throw org.openfinance.exception.InvalidTransactionException.liabilityConversion(
                    "archived",
                    "This account was converted to a liability. Use the liability to record new movements, or undo the conversion first");
        }
    }

    public void setBalance(BigDecimal value) {
        requireEditableLedger();
        this.balance = value;
    }

    /** Closure retains value; deletion or conversion ends this account's contribution. */
    public boolean isPresentAt(java.time.LocalDate date) {
        return (deletedDate == null || date.isBefore(deletedDate))
                && (liabilityConvertedAt == null || date.isBefore(liabilityConvertedAt));
    }

    /** Flag indicating whether interest calculation is enabled for this account. */
    @NotNull(message = "{account.isInterestEnabled.notnull}")
    @Column(name = "is_interest_enabled", nullable = false)
    @Builder.Default
    private Boolean isInterestEnabled = false;

    /** The period on which interest is compounded. */
    @Enumerated(EnumType.STRING)
    @Column(name = "interest_period", length = 20)
    private InterestPeriod interestPeriod;

    /** Collection of interest rate variations over time for this account. */
    @OneToMany(mappedBy = "account", cascade = CascadeType.ALL, orphanRemoval = true)
    @ToString.Exclude
    @Builder.Default
    private List<InterestRateVariation> interestRateVariations = new ArrayList<>();

    /** Timestamp when the account was created. Automatically set by Hibernate on first insert. */
    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    /**
     * Timestamp when the account was last updated. Automatically updated by Hibernate on any
     * modification.
     */
    @UpdateTimestamp
    @Column(name = "updated_at")
    private LocalDateTime updatedAt;

    /**
     * Override equals to use business key (userId + name) instead of ID. This prevents issues with
     * detached entities and ensures logical equality.
     */
    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof Account)) return false;
        Account other = (Account) o;
        // Prefer database identity when available
        if (this.id != null && other.id != null) {
            return this.id.equals(other.id);
        }
        // Fall back to business key (userId + name) when id is not assigned yet
        return java.util.Objects.equals(this.userId, other.userId)
                && java.util.Objects.equals(this.name, other.name);
    }

    /** Override hashCode to match equals implementation. */
    @Override
    public int hashCode() {
        // If ID is assigned, use it for hashCode to be consistent with equals
        if (this.id != null) {
            return this.id.hashCode();
        }
        return java.util.Objects.hash(this.userId, this.name);
    }

    /**
     * Override toString to prevent logging encrypted data. Requirement: Security - Never log
     * encrypted fields in plain text
     */
    @Override
    public String toString() {
        return "Account{"
                + "id="
                + id
                + ", userId="
                + userId
                + ", name='[ENCRYPTED]'"
                + ", accountNumber='"
                + accountNumber
                + '\''
                + ", type="
                + type
                + ", currency='"
                + currency
                + '\''
                + ", balance="
                + balance
                + ", isActive="
                + isActive
                + ", createdAt="
                + createdAt
                + ", updatedAt="
                + updatedAt
                + '}';
    }
}
