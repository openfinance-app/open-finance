package org.openfinance.service.bank;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Mapping;
import org.openfinance.dto.BankApi.Overview;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Result;
import org.openfinance.dto.BankApi.Schedule;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.BankAccountLink;
import org.openfinance.entity.BankConnection;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.service.ImportConfirmationExecutor;
import org.openfinance.service.bank.BankConnector.Snapshot;
import org.openfinance.util.ReportingClock;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class BankSyncServiceImpl implements BankSyncService {
    record Poll(Long owner, Long id) {}

    private final List<BankConnector> connectors;
    private final BankStore store;
    private final BankVault vault;
    private final BankOverview overview;
    private final ImportConfirmationExecutor imports;
    private final ApplicationEventPublisher events;
    private final Set<Long> running = ConcurrentHashMap.newKeySet();

    @Override
    public Overview list(Long owner) {
        return overview.list(owner);
    }

    @Override
    public List<Institution> institutions(Setup setup) {
        vault.requireKey();
        return connector(setup.provider()).institutions(setup);
    }

    @Override
    public Result connect(Long owner, Long existingId, Setup setup) {
        vault.requireKey();
        if (existingId == null) {
            BankConnection connection = new BankConnection();
            connection.setUserId(owner);
            connection.setProvider(setup.provider());
            return begin(connection, new BankState(), setup);
        }
        return exclusive(
                owner,
                existingId,
                connection -> {
                    if (connection.getProvider() != setup.provider())
                        throw new BankSyncException(Code.INVALID_SETUP);
                    BankState state = vault.open(connection);
                    state.clearJob();
                    return begin(connection, state, setup);
                });
    }

    private Result begin(BankConnection connection, BankState state, Setup setup) {
        BankConnector connector = connector(setup.provider());
        String redirect = connector.begin(state, setup);
        connection.setProblem(null);
        // Commit the exchanged one-time token before discovery so failed reads are retryable.
        BankConnection saved = store.save(connection, state);
        if (state.pending()) pollIfNeeded(saved, state);
        else if (!saved.isPaused()) read(saved, state, connector, false);
        return new Result(saved.getId(), redirect);
    }

    @Override
    public void advance(Long owner, Long id, Reply reply) {
        exclusive(
                owner,
                id,
                connection -> {
                    BankState state = vault.open(connection);
                    boolean consent = connection.getProvider() == Provider.ENABLE_BANKING;
                    if (consent && state.authState == null)
                        throw new BankSyncException(Code.AUTHORIZATION);
                    if (!consent
                            && (reply.error() != null
                                    || reply.code() != null
                                    || reply.state() != null))
                        throw new BankSyncException(Code.AUTHORIZATION);
                    if (!state.pending()) return null;
                    if (connection.isPaused() && state.job != null)
                        throw new BankSyncException(Code.PAUSED);
                    BankConnector connector = connector(connection.getProvider());
                    try {
                        // A successful retry must clear the previous error even when the
                        // provider is still processing the same job.
                        boolean retrying =
                                state.syncAccountKey == null && connection.getProblem() != null;
                        if (!connector.complete(state, reply) && !retrying) {
                            // Poll again without rewriting the vault on every unchanged step.
                            pollIfNeeded(connection, state);
                            return null;
                        }
                    } catch (BankSyncException ex) {
                        if (consent && state.authState == null) {
                            // Only a verified callback consumes the nonce. Never use the
                            // requested expiry to extend a previous session after a failed renewal.
                            state.validUntil = null;
                            Code problem =
                                    reply.error() == null ? Code.CONSENT_FAILED : ex.getCode();
                            connection.setProblem(problem.name());
                            store.save(connection, state);
                            if (reply.error() != null) return null;
                            throw new BankSyncException(problem);
                        }
                        if (connection.getProvider() == Provider.SOPHTRON
                                && ex.getCode() != Code.CHALLENGE) problem(connection, state, ex);
                        throw ex;
                    }
                    if (!consent && !state.pending() && !connection.isPaused()) {
                        // Finish a Sophtron job and save its result together. A failed write
                        // leaves the pending job available to resume.
                        read(connection, state, connector, false);
                        return null;
                    }
                    if (state.syncAccountKey == null) connection.setProblem(null);
                    BankConnection saved = store.save(connection, state);
                    if (state.pending()) pollIfNeeded(saved, state);
                    else if (!saved.isPaused()) read(saved, state, connector, consent);
                    return null;
                });
    }

    @Override
    public void select(Long owner, Long id, Mapping mapping) {
        exclusive(
                owner,
                id,
                connection -> {
                    BankState state = vault.open(connection);
                    requireReady(state);
                    BankConnection selected = store.select(owner, connection, state, mapping);
                    if (!selected.isPaused()) startSync(selected, state);
                    return null;
                });
    }

    @Override
    public Long reviewOpening(Long owner, Long id, String key) {
        return exclusive(owner, id, connection -> store.reviewOpening(connection, key));
    }

    @Override
    public void schedule(Long owner, Long id, Schedule schedule) {
        exclusive(
                owner,
                id,
                connection -> {
                    store.schedule(connection, schedule);
                    if (!schedule.paused()) pollIfNeeded(connection, vault.open(connection));
                    return null;
                });
    }

    @Override
    public void unlink(Long owner, Long id, String key) {
        exclusive(
                owner,
                id,
                connection -> {
                    BankState state = vault.open(connection);
                    if (state.job != null && !state.expired())
                        throw new BankSyncException(Code.BUSY);
                    store.unlink(owner, connection, state, key);
                    return null;
                });
    }

    @Override
    public void sync(Long owner, Long id, boolean scheduled) {
        sync(owner, id, scheduled, null);
    }

    @Override
    public void syncAccount(Long owner, Long id, String key) {
        if (key == null || key.isBlank()) throw new BankSyncException(Code.MAPPING);
        sync(owner, id, false, key);
    }

    private void sync(Long owner, Long id, boolean scheduled, String key) {
        exclusive(
                owner,
                id,
                connection -> {
                    if (connection.isPaused()) throw new BankSyncException(Code.PAUSED);
                    BankState state = vault.open(connection);
                    if (scheduled
                            && (!connection.isDaily()
                                    || state.pending()
                                    || store.links(connection).isEmpty()
                                    || connection.getLastAttempt() != null
                                            && connection
                                                    .getLastAttempt()
                                                    .isAfter(
                                                            LocalDateTime.now(ZoneOffset.UTC)
                                                                    .minusDays(1)))) return null;
                    requireReady(state);
                    state.syncAccountKey = key;
                    if (key != null && state.currencyBlock(key) == null)
                        state.accountSyncs.remove(key);
                    startSync(connection, state);
                    return null;
                });
    }

    private static void requireReady(BankState state) {
        if (state.pending()) throw new BankSyncException(Code.BUSY);
        if (state.provider == Provider.ENABLE_BANKING
                && (state.session == null || state.validUntil == null))
            throw new BankSyncException(Code.AUTHORIZATION);
    }

    private void startSync(BankConnection connection, BankState state) {
        BankConnector connector = connector(connection.getProvider());
        List<String> keys =
                store.syncLinks(connection, state).stream()
                        .map(BankAccountLink::getRemoteKey)
                        .toList();
        try {
            connector.refresh(state, keys);
        } catch (BankSyncException ex) {
            problem(connection, state, ex);
            return;
        }
        if (state.pending()) {
            if (state.syncAccountKey == null) {
                connection.setLastAttempt(LocalDateTime.now(ZoneOffset.UTC));
                connection.setProblem(null);
            }
            pollIfNeeded(store.save(connection, state), state);
        } else read(connection, state, connector, false);
    }

    private void read(
            BankConnection connection,
            BankState state,
            BankConnector connector,
            boolean afterConsent) {
        LocalDate today = ReportingClock.today();
        List<Long> autoAddIds;
        try {
            Map<String, LocalDate> starts = startDates(store.syncLinks(connection, state));
            Snapshot snapshot = connector.read(state, starts, today);
            if (afterConsent || starts.isEmpty())
                connector.discoverAccounts(state, starts.keySet());
            autoAddIds = store.apply(connection.getUserId(), connection, state, snapshot, today);
        } catch (BankSyncException ex) {
            problem(connection, state, ex);
            return;
        }
        if (!autoAddIds.isEmpty()) imports.startBankSyncImports(connection.getUserId(), autoAddIds);
    }

    private Map<String, LocalDate> startDates(List<BankAccountLink> links) {
        Map<String, LocalDate> starts = new LinkedHashMap<>();
        for (BankAccountLink link : links) {
            LocalDate from = link.getStartDate();
            if (link.getSyncedThrough() != null) {
                // Overlap for late posting. Receipts make re-reading safe after edits or skips.
                LocalDate overlap = link.getSyncedThrough().minusDays(7);
                if (overlap.isAfter(from)) from = overlap;
            }
            starts.put(link.getRemoteKey(), from);
        }
        return starts;
    }

    private void problem(BankConnection connection, BankState state, BankSyncException ex) {
        boolean renew = ex.getCode() == Code.AUTHORIZATION || ex.getCode() == Code.EXPIRED;
        if (state.syncAccountKey == null) {
            connection.setLastAttempt(LocalDateTime.now(ZoneOffset.UTC));
            connection.setProblem(ex.getCode().name());
        } else {
            // A single account cannot postpone the daily check for the other accounts.
            if (renew) connection.setProblem(ex.getCode().name());
            else state.finishAccountSync(0, ex.getCode());
        }
        if (renew) state.clearJob();
        store.save(connection, state);
    }

    private void pollIfNeeded(BankConnection connection, BankState state) {
        if (state.job != null && state.challenge == null && !connection.isPaused())
            events.publishEvent(new Poll(connection.getUserId(), connection.getId()));
    }

    @Override
    public void disconnect(Long owner, Long id) {
        exclusive(
                owner,
                id,
                connection -> {
                    try {
                        connector(connection.getProvider()).disconnect(vault.open(connection));
                    } catch (BankSyncException ignored) {
                        // A revoked consent or lost key must never prevent removal of local
                        // credentials.
                    }
                    store.remove(connection);
                    return null;
                });
    }

    private BankConnector connector(Provider provider) {
        return connectors.stream()
                .filter(c -> c.provider() == provider)
                .findFirst()
                .orElseThrow(() -> new BankSyncException(Code.INVALID_SETUP));
    }

    private <T> T exclusive(Long owner, Long id, Function<BankConnection, T> action) {
        if (!running.add(id)) throw new BankSyncException(Code.BUSY);
        try {
            return action.apply(store.owned(owner, id));
        } finally {
            running.remove(id);
        }
    }
}
