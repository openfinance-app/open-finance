package org.openfinance.service.bank;

import static org.openfinance.service.bank.BankData.array;
import static org.openfinance.service.bank.BankData.field;
import static org.openfinance.service.bank.BankData.hash;
import static org.openfinance.service.bank.BankData.money;
import static org.openfinance.service.bank.BankData.required;
import static org.openfinance.service.bank.BankData.text;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.service.bank.BankState.Remote;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
class SimpleFinConnector implements BankConnector {
    private static final Set<String> LUNCH_FLOW =
            Set.of(
                    "lunchflow.app",
                    "www.lunchflow.app",
                    "app.lunchflow.app",
                    "api.lunchflow.app",
                    "bridge.lunchflow.app",
                    "simplefin.lunchflow.app");
    private static final Set<String> BRIDGE =
            Set.of("beta-bridge.simplefin.org", "bridge.simplefin.org");
    private final BankHttp http;

    @Override
    public Provider provider() {
        return Provider.SIMPLEFIN;
    }

    @Override
    public String begin(BankState state, Setup request) {
        try {
            String token = required(request.secret());
            URI claim =
                    endpoint(
                            new String(Base64.getDecoder().decode(token), StandardCharsets.UTF_8),
                            false);
            String name = bridge(claim);
            String accessUrl = http.claim(claim);
            URI access = endpoint(accessUrl, true);
            if (!name.equals(bridge(access))) throw new BankSyncException(Code.INVALID_SETUP);
            state.name = name;
            state.secret = accessUrl;
            return null;
        } catch (IllegalArgumentException e) {
            throw new BankSyncException(Code.INVALID_SETUP);
        }
    }

    private static String bridge(URI uri) {
        String host = uri.getHost();
        if ("api.banksync.io".equals(host)) return "BankSync";
        if (LUNCH_FLOW.contains(host)) return "Lunch Flow";
        if (BRIDGE.contains(host)) return "SimpleFIN Bridge";
        throw new BankSyncException(Code.INVALID_SETUP);
    }

    /** The setup token is untrusted input. Validate both URLs before sending a request. */
    private static URI endpoint(String value, boolean access) {
        URI uri = URI.create(value);
        String user = uri.getUserInfo();
        if (!"https".equals(uri.getScheme())
                || uri.getHost() == null
                || uri.getFragment() != null
                || uri.getPort() != -1 && uri.getPort() != 443
                || uri.getRawPath().isBlank()
                || !uri.normalize().equals(uri)
                || (access
                        ? user == null || !user.matches("[^:]+:.+") || uri.getRawQuery() != null
                        : user != null)) throw new BankSyncException(Code.INVALID_SETUP);
        bridge(uri);
        return uri;
    }

    @Override
    public Snapshot read(BankState state, Map<String, LocalDate> starts, LocalDate today) {
        URI access = endpoint(state.secret, true);
        String base =
                "https://"
                        + access.getHost()
                        + access.getRawPath().replaceFirst("/+$", "")
                        + "/accounts?";
        String auth =
                "Basic "
                        + Base64.getEncoder()
                                .encodeToString(
                                        access.getUserInfo().getBytes(StandardCharsets.UTF_8));
        LocalDate from = starts.values().stream().min(LocalDate::compareTo).orElse(today);
        String accountId = state.syncAccountId();
        int days = "api.banksync.io".equals(access.getHost()) ? 365 : 90;
        History history = new History();
        boolean partial = false;
        // Many bridges restrict the history in a single request. Use half-open, non-overlapping
        // windows.
        do {
            LocalDate until =
                    from.plusDays(days).isAfter(today) ? today.plusDays(1) : from.plusDays(days);
            String query =
                    starts.isEmpty()
                            ? "balances-only=1"
                            : "start-date=" + unix(from) + "&end-date=" + unix(until);
            if ("api.banksync.io".equals(access.getHost())) query += "&extra=1";
            if (accountId != null)
                query += "&account=" + URLEncoder.encode(accountId, StandardCharsets.UTF_8);
            JsonNode response = http.json("GET", URI.create(base + query), auth, null);
            partial |= hasErrors(response, accountId);
            history.addWindow(response, access.getHost(), accountId, starts, from, until);
            // If one account is absent from an earlier window, keep its cursor for a retry.
            for (String key : starts.keySet()) {
                if (starts.get(key).isBefore(until)
                        && history.accounts.stream().noneMatch(a -> key.equals(a.key())))
                    partial = true;
            }
            from = until;
        } while (!from.isAfter(today));
        if (accountId != null && partial)
            throw new BankSyncException(
                    history.accounts.isEmpty() ? Code.MISSING_ACCOUNT : Code.INCOMPLETE);
        return history.snapshot(state, partial);
    }

    /** Evidence belongs to one read and one account, even when a bridge paginates history. */
    private final class History {
        private final List<Remote> accounts = new ArrayList<>();
        private final Map<String, List<Entry>> entries = new LinkedHashMap<>();
        private final Map<String, String> units = new HashMap<>();
        private final Map<String, Code> issues = new HashMap<>();

        void addWindow(
                JsonNode response,
                String host,
                String accountId,
                Map<String, LocalDate> starts,
                LocalDate from,
                LocalDate until) {
            Map<String, String> institutions = institutions(response);
            accounts.clear();
            for (JsonNode node : array(response, "accounts")) {
                // Some bridges return the whole account set even for a filtered request.
                if (accountId != null && !accountId.equals(text(node, "id"))) continue;
                String institution = text(node.path("org"), "name");
                if (institution == null) institution = institutions.get(text(node, "conn_id"));
                Remote remote = remote(node, host, institution);
                if (remote == null) continue;
                String key = remote.key();
                if (!remote.needsCurrency()) {
                    String previous = units.putIfAbsent(key, remote.currency());
                    if (previous != null && !previous.equals(remote.currency()))
                        issues.put(key, Code.MULTIPLE_CURRENCIES);
                }
                accounts.add(remote);
                LocalDate start = starts.get(key);
                if (start == null || issues.containsKey(key)) continue;
                List<Entry> rows = entries.computeIfAbsent(key, ignored -> new ArrayList<>());
                addTransactions(
                        rows, node, remote.currency(), start.isAfter(from) ? start : from, until);
            }
        }

        Snapshot snapshot(BankState state, boolean partial) {
            // SimpleFIN amounts use the account currency. A later window can supply
            // the missing code, but conflicting windows cannot be combined.
            for (int i = 0; i < accounts.size(); i++) {
                Remote remote = accounts.get(i);
                String key = remote.key();
                if (issues.containsKey(key)) {
                    accounts.set(i, remote.withCurrency(Remote.UNKNOWN_CURRENCY));
                    entries.remove(key);
                    continue;
                }
                if (remote.needsCurrency() && units.containsKey(key)) {
                    remote = remote.withCurrency(units.get(key));
                    accounts.set(i, remote);
                }
                if (!entries.containsKey(key)) continue;
                Code issue = state.currencyIssue(remote);
                if (issue != null) {
                    issues.put(key, issue);
                    entries.remove(key);
                    continue;
                }
                String unit = state.resolved(remote).currency();
                entries.get(key)
                        .replaceAll(
                                row ->
                                        Remote.UNKNOWN_CURRENCY.equals(row.currency())
                                                ? row.withCurrency(unit)
                                                : row);
            }
            state.replaceAccounts(accounts);
            return new Snapshot(entries, partial, issues);
        }
    }

    private void addTransactions(
            List<Entry> rows, JsonNode node, String unit, LocalDate from, LocalDate until) {
        // The protocol allows omission when no transactions are available.
        if (!node.hasNonNull("transactions")) return;
        for (JsonNode tx : array(node, "transactions")) {
            if (tx.path("pending").asBoolean()) continue;
            if (!tx.path("posted").canConvertToLong())
                throw new BankSyncException(Code.INVALID_DATA);
            if (tx.path("posted").asLong() == 0) continue;
            LocalDate posted =
                    Instant.ofEpochSecond(tx.path("posted").asLong())
                            .atZone(ZoneOffset.UTC)
                            .toLocalDate();
            if (posted.isBefore(from) || !posted.isBefore(until)) continue;
            rows.add(
                    new Entry(
                            field(tx, "id"),
                            posted,
                            money(field(tx, "amount")),
                            unit,
                            text(tx, "payee"),
                            text(tx, "description"),
                            text(tx, "memo")));
        }
    }

    private boolean hasErrors(JsonNode response, String accountId) {
        if (!response.path("errors").isEmpty()) return true;
        // A bridge can report errors for unrelated accounts. Unscoped errors still apply.
        for (JsonNode error : response.path("errlist")) {
            String affected = text(error, "account_id");
            if (accountId == null || affected == null || accountId.equals(affected)) return true;
        }
        return false;
    }

    private long unix(LocalDate date) {
        return date.atStartOfDay().toEpochSecond(ZoneOffset.UTC);
    }

    // A bridge can aggregate several banks. A connection's display name can include a
    // login nickname, so only retain the organization name.
    private Map<String, String> institutions(JsonNode response) {
        Map<String, String> names = new HashMap<>();
        for (JsonNode connection : response.path("connections")) {
            String id = text(connection, "conn_id");
            String name = text(connection, "org_name");
            if (id != null && name != null) names.put(id, name);
        }
        return names;
    }

    private Remote remote(JsonNode node, String host, String institutionName) {
        String id = field(node, "id");
        String name = field(node, "name");
        // The protocol uses URLs for custom units such as reward points. They cannot
        // be assigned a fiat currency, and the URL is never followed.
        String unit = text(node, "currency");
        if (unit != null && unit.matches("(?i)https?://.+")) return null;
        String type =
                Objects.toString(
                        text(
                                node.path("extra"),
                                "account_type",
                                "account-type",
                                "type",
                                "accountType"),
                        Objects.toString(text(node, "type"), ""));
        String subtype =
                Objects.toString(
                        text(node.path("extra"), "account_subtype", "subtype", "sub_type"), "");
        String label = (type + " " + subtype + " " + name).toLowerCase(Locale.ROOT);
        // Some bridges include holdings even on a savings account, but only on the history
        // response. Keep clearly identified deposit accounts consistent across both reads.
        boolean deposit =
                label.matches(
                        ".*\\b(checking|savings?|depository|current account|compte courant|[ée]pargne|livret)\\b.*");
        if (BankData.excluded(type)
                || BankData.excluded(subtype)
                || type.isBlank() && BankData.excluded(name)
                || !node.path("holdings").isEmpty() && !deposit) return null;
        long at = node.path("balance-date").asLong();
        BigDecimal value = money(text(node, "balance"));
        return new Remote(
                hash(bridge(URI.create("https://" + host)), id),
                id,
                name,
                unit,
                label.contains("saving") || label.contains("livret") || label.contains("pargne")
                        ? AccountType.SAVINGS
                        : AccountType.CHECKING,
                value,
                at > 0 ? Instant.ofEpochSecond(at) : null,
                null,
                false,
                institutionName,
                false);
    }
}
