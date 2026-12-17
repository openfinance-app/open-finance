package org.openfinance.service.bank;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.AccountRequest;
import org.openfinance.dto.BankApi.Mapping;
import org.openfinance.dto.BankApi.Review;
import org.openfinance.dto.BankApi.Schedule;
import org.openfinance.dto.BankApi.Selection;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankAccountLink;
import org.openfinance.entity.BankConnection;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.BankAccountLinkRepository;
import org.openfinance.repository.BankConnectionRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.InstitutionRepository;
import org.openfinance.service.AccountService;
import org.openfinance.service.bank.BankConnector.Snapshot;
import org.openfinance.service.bank.BankState.Remote;
import org.openfinance.util.ReportingClock;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Keep all network I/O outside SQLite write transactions. Each snapshot commits with its cursor.
 */
@Service
@RequiredArgsConstructor
@Transactional
class BankStore {
    private final BankConnectionRepository connections;
    private final BankAccountLinkRepository links;
    private final AccountRepository accounts;
    private final AccountService accountService;
    private final CurrencyRepository currencies;
    private final InstitutionRepository institutions;
    private final BankVault vault;
    private final BankInbox inbox;
    private final JdbcTemplate jdbc;

    @Transactional(readOnly = true)
    public BankConnection owned(Long owner, Long id) {
        return connections
                .findByIdAndUserId(id, owner)
                .orElseThrow(() -> new ResourceNotFoundException(id));
    }

    @Transactional(readOnly = true)
    public List<BankAccountLink> links(BankConnection connection) {
        return links.findByConnectionIdOrderById(connection.getId());
    }

    @Transactional(readOnly = true)
    public List<BankAccountLink> syncLinks(BankConnection connection, BankState state) {
        if (state.syncAccountKey == null) return links(connection);
        BankAccountLink link = linked(connection, state.syncAccountKey);
        requireAccount(
                connection.getUserId(), link.getAccountId(), state.account(link.getRemoteKey()));
        return List.of(link);
    }

    public BankConnection save(BankConnection connection, BankState state) {
        if (connection.getId() != null) reserveWrite(connection);
        return persist(connection, state);
    }

    // Take the SQLite writer lock before a merge or snapshot read. Concurrent polls of
    // different banks can otherwise invalidate each other's WAL snapshots mid-transaction.
    private void reserveWrite(BankConnection connection) {
        if (jdbc.update(
                        "UPDATE bank_connections SET version = version WHERE id = ? AND user_id = ? AND version = ?",
                        connection.getId(),
                        connection.getUserId(),
                        connection.getVersion())
                != 1) throw new BankSyncException(Code.BUSY);
    }

    private BankConnection persist(BankConnection connection, BankState state) {
        vault.seal(connection, state);
        return connections.saveAndFlush(connection);
    }

    public void schedule(BankConnection connection, Schedule schedule) {
        reserveWrite(connection);
        connection.setPaused(schedule.paused());
        connection.setDaily(schedule.daily());
        if (schedule.autoAdd() != null) connection.setAutoAdd(schedule.autoAdd());
        connections.save(connection);
    }

    public void remove(BankConnection connection) {
        reserveWrite(connection);
        connections.delete(connection);
    }

    public void unlink(Long userId, BankConnection connection, BankState state, String key) {
        if (!userId.equals(connection.getUserId())) throw new BankSyncException(Code.MAPPING);
        reserveWrite(connection);
        links.delete(linked(connection, key));
        if (state.accountSyncs.remove(key) != null) persist(connection, state);
    }

    private BankAccountLink linked(BankConnection connection, String key) {
        return links(connection).stream()
                .filter(row -> row.getRemoteKey().equals(key))
                .findFirst()
                .orElseThrow(() -> new BankSyncException(Code.MAPPING));
    }

    public Long reviewOpening(BankConnection connection, String key) {
        BankState state = vault.open(connection);
        if (state.pending()) throw new BankSyncException(Code.BUSY);
        reserveWrite(connection);
        BankAccountLink link = linked(connection, key);
        Remote remote = state.account(key);
        Account account = requireAccount(connection.getUserId(), link.getAccountId(), remote);
        return inbox.correction(connection, link, remote, account);
    }

    public BankConnection select(
            Long userId, BankConnection connection, BankState state, Mapping mapping) {
        reserveWrite(connection);
        Set<String> keys = new HashSet<>();
        Set<Long> selected = new HashSet<>();
        links(connection).forEach(link -> keys.add(link.getRemoteKey()));
        List<BankAccountLink> mapped = new ArrayList<>();
        BankInstitutions directory = new BankInstitutions(institutions, userId);
        for (Selection choice : mapping.accounts()) {
            Remote remote = state.account(choice.key());
            if (!keys.add(remote.key())
                    || choice.since().getYear() < 1900
                    || choice.since().isAfter(ReportingClock.today()))
                throw new BankSyncException(Code.MAPPING);
            Long accountId = choice.accountId();
            if (accountId == null)
                accountId =
                        create(userId, choice, remote, directory.resolve(state, remote, choice));
            if (!selected.add(accountId) || links.existsByAccountId(accountId))
                throw new BankSyncException(Code.MAPPING);
            requireAccount(userId, accountId, remote);
            BankAccountLink link = new BankAccountLink();
            link.setConnectionId(connection.getId());
            link.setAccountId(accountId);
            link.setRemoteKey(remote.key());
            link.setStartDate(choice.since());
            link.setOpeningPending(choice.accountId() == null);
            mapped.add(link);
        }
        links.saveAll(mapped);
        if (mapping.autoAdd() == null) return connection;
        connection.setAutoAdd(mapping.autoAdd());
        return connections.saveAndFlush(connection);
    }

    private Long create(Long owner, Selection choice, Remote remote, Long institutionId) {
        String name = BankData.required(choice.name());
        AccountType type = choice.type() == null ? remote.type() : choice.type();
        if (type == null || !type.supportsBankSync() || !currencies.existsByCode(remote.currency()))
            throw new BankSyncException(Code.MAPPING);
        AccountRequest request =
                AccountRequest.builder()
                        .name(name)
                        .type(type)
                        .institutionId(institutionId)
                        .currency(remote.currency())
                        .initialBalance(BigDecimal.ZERO)
                        .openingDate(choice.since())
                        .build();
        return accountService.createAccount(owner, request).getId();
    }

    private Account requireAccount(Long owner, Long accountId, Remote remote) {
        Account account =
                accounts.findByIdAndUserId(accountId, owner)
                        .orElseThrow(() -> new BankSyncException(Code.MAPPING));
        if (!account.getType().supportsBankSync()
                || !Boolean.TRUE.equals(account.getIsActive())
                || account.getDeletedDate() != null
                || !remote.currency().equals(account.getCurrency()))
            throw new BankSyncException(Code.MAPPING);
        return account;
    }

    public List<Long> apply(
            Long userId,
            BankConnection connection,
            BankState state,
            Snapshot snapshot,
            LocalDate today) {
        reserveWrite(connection);
        List<BankAccountLink> mapped = syncLinks(connection, state);
        List<Long> autoAddIds = new ArrayList<>();
        // Never post ahead of an unfinished opening review or another in-flight batch.
        boolean autoAdd = connection.isAutoAdd() && !snapshot.partial();
        Set<Long> waiting =
                autoAdd
                        ? inbox.pending(userId).stream()
                                .map(Review::accountId)
                                .collect(Collectors.toSet())
                        : Set.of();
        int count = 0;
        Code issue = snapshot.partial() ? Code.INCOMPLETE : null;
        for (BankAccountLink link : mapped) {
            String key = link.getRemoteKey();
            if (!snapshot.entries().containsKey(key)
                    || state.accounts.stream().noneMatch(r -> r.key().equals(key))) {
                issue = Code.MISSING_ACCOUNT;
                continue;
            }
            Remote remote = state.account(key);
            Account target = requireAccount(userId, link.getAccountId(), remote);
            // A partial first window cannot establish the opening position. Retry the full
            // window before reserving any of its transaction IDs.
            if (Boolean.TRUE.equals(link.getOpeningPending()) && snapshot.partial()) continue;
            BankInbox.Staged staged =
                    inbox.stage(
                            connection,
                            link,
                            remote,
                            target,
                            snapshot.entries().get(key),
                            today,
                            autoAdd && !waiting.contains(link.getAccountId()));
            count += staged.count();
            if (staged.autoAddId() != null) autoAddIds.add(staged.autoAddId());
            if (Boolean.TRUE.equals(link.getOpeningPending())) link.setOpeningPending(false);
            if (!snapshot.partial()) {
                link.setSyncedThrough(today);
                state.accountSyncs.remove(key);
            }
        }
        if (state.syncAccountKey != null) {
            state.finishAccountSync(count, issue);
        } else {
            connection.setLastCount(count);
            connection.setLastAttempt(LocalDateTime.now(ZoneOffset.UTC));
            if (issue == null) connection.setLastSync(connection.getLastAttempt());
            connection.setProblem(issue == null ? null : issue.name());
        }
        persist(connection, state);
        return autoAddIds;
    }
}
