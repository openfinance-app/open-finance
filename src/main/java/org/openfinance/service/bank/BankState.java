package org.openfinance.service.bank;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.openfinance.dto.BankApi.AccountSync;
import org.openfinance.dto.BankApi.Challenge;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;

/**
 * Only persisted inside BankConnection.payload. Bank logins and MFA answers have no fields here.
 */
@JsonIgnoreProperties("lastCounts")
final class BankState {
    public Long owner;
    public Provider provider;
    public String name;
    public String clientId;
    public String secret;
    public String institutionId;
    public String country;
    public String session;
    public Instant validUntil;
    public String authState;
    public Instant started;
    public String job;
    public Challenge challenge;
    public List<String> refreshQueue = new ArrayList<>();
    // Keep the selected account through asynchronous refresh, polling and verification.
    public String syncAccountKey;
    public Map<String, AccountSync> accountSyncs = new HashMap<>();
    // Keep confirmations separate from provider data so a refresh cannot overwrite either.
    public Map<String, String> confirmedCurrencies = new HashMap<>();
    public List<Remote> accounts = new ArrayList<>();

    record Remote(
            String key,
            String id,
            String name,
            String currency,
            AccountType type,
            BigDecimal balance,
            Instant balanceAt,
            LocalDate balanceDate,
            boolean availableOnly,
            String institutionName,
            boolean inferredCurrency) {
        static final String UNKNOWN_CURRENCY = "XXX";

        Remote {
            if (key == null || id == null || name == null)
                throw new BankSyncException(Code.INVALID_DATA);
            currency = BankData.currency(currency);
        }

        Remote(
                String key,
                String id,
                String name,
                String currency,
                AccountType type,
                String institutionName) {
            this(key, id, name, currency, type, null, null, null, false, institutionName, false);
        }

        boolean needsCurrency() {
            return UNKNOWN_CURRENCY.equals(currency);
        }

        Remote withInferredCurrency(String unit) {
            // The original key identifies the link and its imported transactions across renewals.
            return new Remote(
                    key,
                    id,
                    name,
                    unit,
                    type,
                    null,
                    null,
                    null,
                    false,
                    institutionName,
                    !UNKNOWN_CURRENCY.equals(unit));
        }

        Remote withCurrency(String unit) {
            return new Remote(
                    key,
                    id,
                    name,
                    unit,
                    type,
                    balance,
                    balanceAt,
                    balanceDate,
                    availableOnly,
                    institutionName,
                    inferredCurrency);
        }

        Remote withBalance(BigDecimal value, String reported, boolean availableOnly) {
            // A statement date has no time or offset. Inventing midnight shifts it west of UTC.
            boolean dateOnly = reported != null && reported.length() == 10;
            return new Remote(
                    key,
                    id,
                    name,
                    currency,
                    type,
                    value,
                    dateOnly ? null : BankData.instant(reported),
                    dateOnly ? BankData.date(reported) : null,
                    availableOnly,
                    institutionName,
                    inferredCurrency);
        }

        String reportedAt() {
            return balanceDate != null ? balanceDate.toString() : Objects.toString(balanceAt, null);
        }
    }

    Remote account(String key) {
        return accounts.stream()
                .filter(a -> a.key().equals(key))
                .findFirst()
                .orElseThrow(() -> new BankSyncException(Code.MISSING_ACCOUNT));
    }

    Remote resolved(Remote remote) {
        String confirmed = confirmedCurrencies.get(remote.key());
        return remote.needsCurrency() && confirmed != null
                ? remote.withCurrency(confirmed)
                : remote;
    }

    Code currencyBlock(String key) {
        AccountSync sync = accountSyncs.get(key);
        if (sync == null) return null;
        if (Code.MULTIPLE_CURRENCIES.name().equals(sync.problem())) return Code.MULTIPLE_CURRENCIES;
        if (Code.CURRENCY_CONFLICT.name().equals(sync.problem())) return Code.CURRENCY_CONFLICT;
        return null;
    }

    Code currencyIssue(Remote remote) {
        String confirmed = confirmedCurrencies.get(remote.key());
        if (remote.needsCurrency()) {
            // A blank response after a conflict is not evidence that the conflict went away.
            Code block = currencyBlock(remote.key());
            if (block != null) return block;
            return confirmed == null ? Code.CURRENCY_UNKNOWN : null;
        }
        return confirmed != null && !confirmed.equals(remote.currency())
                ? Code.CURRENCY_CONFLICT
                : null;
    }

    String syncAccountId() {
        return syncAccountKey == null ? null : account(syncAccountKey).id();
    }

    boolean pending() {
        return authState != null || job != null;
    }

    boolean expired() {
        Instant now = Instant.now();
        return validUntil != null && !validUntil.isAfter(now)
                || pending()
                        && (started == null
                                || started.plusSeconds(job != null ? 900 : 1800).isBefore(now));
    }

    void clearJob() {
        job = null;
        challenge = null;
        refreshQueue.clear();
        syncAccountKey = null;
    }

    void finishAccountSync(int count, Code issue) {
        recordAccountSync(syncAccountKey, count, issue);
        clearJob();
    }

    void recordAccountSync(String key, int count, Code issue) {
        // A temporary provider error must not clear an earlier currency conflict.
        Code blocked = currencyBlock(key);
        if (blocked != null && issue != null && issue != Code.MULTIPLE_CURRENCIES) issue = blocked;
        accountSyncs.put(
                key, new AccountSync(Instant.now(), count, issue == null ? null : issue.name()));
    }

    void replaceAccounts(List<Remote> updated) {
        if (updated.stream().map(Remote::key).distinct().count() != updated.size())
            throw new BankSyncException(Code.INVALID_DATA);
        if (syncAccountKey == null) {
            accounts = updated;
            return;
        }
        // A filtered response says nothing about other linked or available accounts.
        Remote selected =
                updated.stream()
                        .filter(row -> row.key().equals(syncAccountKey))
                        .findFirst()
                        .orElseThrow(() -> new BankSyncException(Code.MISSING_ACCOUNT));
        accounts =
                accounts.stream()
                        .map(row -> row.key().equals(syncAccountKey) ? selected : row)
                        .toList();
    }
}
