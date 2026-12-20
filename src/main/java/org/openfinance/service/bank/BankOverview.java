package org.openfinance.service.bank;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi;
import org.openfinance.dto.BankApi.Connection;
import org.openfinance.dto.BankApi.Overview;
import org.openfinance.entity.Account;
import org.openfinance.entity.BankAccountLink;
import org.openfinance.entity.BankConnection;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.BankConnectionRepository;
import org.openfinance.repository.InstitutionRepository;
import org.openfinance.service.bank.BankState.Remote;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
class BankOverview {
    private final BankConnectionRepository connections;
    private final AccountRepository accounts;
    private final InstitutionRepository institutions;
    private final BankStore store;
    private final BankVault vault;
    private final BankInbox inbox;
    private final BankOpenings openings;

    @Transactional(readOnly = true)
    public Overview list(Long owner) {
        List<BankConnection> all = connections.findByUserIdOrderById(owner);
        BankInstitutions directory = new BankInstitutions(institutions, owner);
        Map<Long, Account> ledger =
                all.isEmpty()
                        ? Map.of()
                        : accounts.findByUserId(owner).stream()
                                .collect(Collectors.toMap(Account::getId, Function.identity()));
        return new Overview(
                vault.configured(),
                all.stream().map(connection -> view(connection, ledger, directory)).toList(),
                inbox.pending(owner),
                inbox.unconfirmedByAccount(owner));
    }

    private Connection view(
            BankConnection c, Map<Long, Account> ledger, BankInstitutions directory) {
        Map<String, BankAccountLink> mapped = new HashMap<>();
        store.links(c).forEach(link -> mapped.put(link.getRemoteKey(), link));
        BankState state;
        try {
            state = vault.open(c);
        } catch (BankSyncException e) {
            // Ledger links survive a locked vault. Only use the owner's local accounts here.
            return new Connection(
                    c.getId(),
                    c.getProvider(),
                    null,
                    c.isDaily(),
                    c.isPaused(),
                    c.isAutoAdd(),
                    utc(c.getLastSync()),
                    c.getLastCount(),
                    e.getCode().name(),
                    null,
                    false,
                    false,
                    null,
                    null,
                    unavailableAccounts(mapped.values(), ledger, Map.of()));
        }
        List<BankApi.Account> rows = new ArrayList<>();
        for (Remote remote : state.accounts) {
            BankAccountLink link = mapped.remove(remote.key());
            Account target = link == null ? null : ledger.get(link.getAccountId());
            rows.add(account(c, remote, link, target, state, directory));
        }
        rows.addAll(unavailableAccounts(mapped.values(), ledger, state.accountSyncs));
        String problem = c.getProblem();
        boolean expired = state.expired();
        if (expired) problem = Code.EXPIRED.name();
        return new Connection(
                c.getId(),
                c.getProvider(),
                state.name,
                c.isDaily(),
                c.isPaused(),
                c.isAutoAdd(),
                utc(c.getLastSync()),
                c.getLastCount(),
                problem,
                state.validUntil,
                state.authState != null && !expired,
                state.job != null && !expired && state.challenge == null && !c.isPaused(),
                expired ? null : state.challenge,
                state.job != null && !expired ? state.syncAccountKey : null,
                rows);
    }

    private List<BankApi.Account> unavailableAccounts(
            Iterable<BankAccountLink> links,
            Map<Long, Account> ledger,
            Map<String, BankApi.AccountSync> syncs) {
        List<BankApi.Account> rows = new ArrayList<>();
        for (BankAccountLink link : links) {
            Account target = ledger.get(link.getAccountId());
            if (target == null) continue;
            rows.add(
                    new BankApi.Account(
                            link.getRemoteKey(),
                            target.getName(),
                            target.getCurrency(),
                            target.getType(),
                            null,
                            null,
                            target.getId(),
                            link.getStartDate(),
                            link.getEarliestDate(),
                            target.getBalance(),
                            null,
                            true,
                            false,
                            null,
                            syncs.get(link.getRemoteKey()),
                            false));
        }
        return rows;
    }

    private BankApi.Account account(
            BankConnection connection,
            Remote remote,
            BankAccountLink link,
            Account target,
            BankState state,
            BankInstitutions directory) {
        boolean manual =
                link != null
                        && remote.needsCurrency()
                        && state.confirmedCurrencies.containsKey(remote.key());
        remote = state.resolved(remote);
        boolean unavailable =
                link != null
                        && (target == null
                                || !Boolean.TRUE.equals(target.getIsActive())
                                || !target.getType().supportsBankSync());
        boolean blocked =
                remote.needsCurrency()
                        || state.currencyBlock(remote.key()) != null
                        || target != null && !remote.currency().equals(target.getCurrency());
        BigDecimal balance = target == null || unavailable || blocked ? null : target.getBalance();
        BigDecimal delta =
                remote.balance() != null && balance != null
                        ? remote.balance().subtract(balance)
                        : null;
        return new BankApi.Account(
                remote.key(),
                remote.name(),
                remote.currency(),
                remote.type(),
                blocked ? null : remote.balance(),
                blocked ? null : remote.reportedAt(),
                link == null ? null : link.getAccountId(),
                link == null ? null : link.getStartDate(),
                link == null ? null : link.getEarliestDate(),
                balance,
                delta,
                unavailable,
                link != null
                        && !unavailable
                        && !blocked
                        && !state.pending()
                        && openings.correction(connection, link, target, remote) != null,
                link == null ? directory.suggest(state, remote) : null,
                state.accountSyncs.get(remote.key()),
                manual);
    }

    private Instant utc(LocalDateTime value) {
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }
}
