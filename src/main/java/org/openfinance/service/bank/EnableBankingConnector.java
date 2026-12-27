package org.openfinance.service.bank;

import static org.openfinance.service.bank.BankData.array;
import static org.openfinance.service.bank.BankData.currency;
import static org.openfinance.service.bank.BankData.date;
import static org.openfinance.service.bank.BankData.field;
import static org.openfinance.service.bank.BankData.hash;
import static org.openfinance.service.bank.BankData.instant;
import static org.openfinance.service.bank.BankData.money;
import static org.openfinance.service.bank.BankData.required;
import static org.openfinance.service.bank.BankData.text;

import com.fasterxml.jackson.databind.JsonNode;
import io.jsonwebtoken.Jwts;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.StringJoiner;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.service.bank.BankState.Remote;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
class EnableBankingConnector implements BankConnector {
    private static final String API = "https://api.enablebanking.com";
    // Enable Banking still issues Tilisy links for sandbox and some production flows.
    private static final Set<String> CONSENT_HOSTS =
            Set.of(
                    "auth.enablebanking.com",
                    "tilisy.enablebanking.com",
                    "tilisy-sandbox.enablebanking.com");
    private static final List<String> BALANCES = List.of("ITBD", "CLBD", "XPCD", "ITAV", "CLAV");
    private final BankHttp http;

    @Override
    public Provider provider() {
        return Provider.ENABLE_BANKING;
    }

    @Override
    public List<Institution> institutions(Setup request) {
        BankState state = new BankState();
        credentials(state, request);
        List<Institution> banks = new ArrayList<>();
        for (JsonNode bank : directory(state, state.country)) {
            String name = field(bank, "name");
            banks.add(new Institution(name, name));
        }
        return banks;
    }

    private void credentials(BankState state, Setup request) {
        if (request.clientId() != null || state.clientId == null) {
            state.clientId = required(request.clientId());
            state.secret = required(request.secret());
            state.country = required(request.country()).toUpperCase(Locale.ROOT);
        }
        if (!state.country.matches("[A-Z]{2}")) throw new BankSyncException(Code.INVALID_SETUP);
    }

    JsonNode directory(BankState state, String country) {
        String filter = country == null ? "" : "country=" + country + "&";
        return array(
                http.json(
                        "GET",
                        URI.create(API + "/aspsps?" + filter + "psu_type=personal&service=AIS"),
                        bearer(state),
                        null),
                "aspsps");
    }

    @Override
    public String begin(BankState state, Setup request) {
        credentials(state, request);
        String institution =
                required(
                        Objects.requireNonNullElse(
                                request.institutionId(),
                                Objects.toString(state.institutionId, "")));
        long duration = 0;
        for (JsonNode bank : directory(state, state.country)) {
            if (institution.equals(text(bank, "name")))
                duration = bank.path("maximum_consent_validity").asLong();
        }
        if (duration <= 0) throw new BankSyncException(Code.INVALID_SETUP);
        String authState = UUID.randomUUID().toString();
        Instant started = Instant.now();
        Instant end =
                started.plusSeconds(Math.min(duration, 180L * 86400))
                        .truncatedTo(ChronoUnit.SECONDS);
        Map<String, Object> requestBody =
                Map.of(
                        "access",
                        Map.of(
                                "balances",
                                true,
                                "transactions",
                                true,
                                "valid_until",
                                end.toString()),
                        "aspsp",
                        Map.of("name", institution, "country", state.country),
                        "state",
                        authState,
                        "redirect_url",
                        required(request.redirectUri()),
                        "psu_type",
                        "personal");
        JsonNode response =
                http.json("POST", URI.create(API + "/auth"), bearer(state), requestBody);
        String destination = consentUrl(response);
        state.institutionId = institution;
        state.name = institution;
        state.authState = authState;
        state.started = started;
        state.validUntil = end;
        return destination;
    }

    private static String consentUrl(JsonNode response) {
        String destination = response.path("url").asText("").strip();
        URI uri;
        try {
            uri = URI.create(destination);
        } catch (IllegalArgumentException e) {
            throw new BankSyncException(Code.INVALID_REDIRECT);
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())
                || uri.getRawUserInfo() != null
                || uri.getHost() == null
                || !CONSENT_HOSTS.contains(uri.getHost().toLowerCase(Locale.ROOT))
                || uri.getPort() != -1 && uri.getPort() != 443
                || uri.getRawPath().isBlank()) throw new BankSyncException(Code.INVALID_REDIRECT);
        return destination;
    }

    @Override
    public boolean complete(BankState state, Reply reply) {
        if (state.authState == null
                || !state.authState.equals(reply.state())
                || state.started == null
                || state.started.plusSeconds(1800).isBefore(Instant.now()))
            throw new BankSyncException(Code.AUTHORIZATION);
        // A matching callback ends this attempt, even if the provider returned an error
        // or the one-use code cannot be exchanged. Leave unrelated attempts untouched.
        state.authState = null;
        state.started = null;
        if (reply.error() != null) {
            throw new BankSyncException(
                    switch (reply.error()) {
                        case "server_error", "temporarily_unavailable" -> Code.CONSENT_UNAVAILABLE;
                        case "access_denied" -> Code.CONSENT_DENIED;
                        default -> Code.CONSENT_FAILED;
                    });
        }
        JsonNode response =
                http.json(
                        "POST",
                        URI.create(API + "/sessions"),
                        bearer(state),
                        Map.of("code", required(reply.code())));
        String session = field(response, "session_id");
        Instant expiry = instant(text(response.path("access"), "valid_until"));
        state.replaceAccounts(sessionAccounts(state, array(response, "accounts")));
        state.session = session;
        if (expiry != null) state.validUntil = expiry;
        return true;
    }

    private List<Remote> sessionAccounts(BankState state, JsonNode accounts) {
        List<Remote> found = new ArrayList<>();
        for (JsonNode account : accounts) {
            String kind = text(account, "cash_account_type");
            // Closed or blocked accounts may be listed without a readable session UID.
            String uid = text(account, "uid");
            if (uid == null
                    || "LOAN".equals(kind)
                    || "CARD".equals(kind)
                    || BankData.excluded(text(account, "name"))
                    || BankData.excluded(text(account, "product"))) continue;
            String name = Objects.toString(text(account, "name", "product", "details"), state.name);
            String iban = text(account.path("account_id"), "iban");
            if (iban != null && iban.length() > 4)
                name += " ••" + iban.substring(iban.length() - 4);
            String unit = currency(text(account, "currency"));
            String identity = field(account, "identification_hash");
            found.add(
                    new Remote(
                            accountKey(state, identity, unit),
                            uid,
                            name,
                            unit,
                            "SVGS".equals(kind) ? AccountType.SAVINGS : AccountType.CHECKING,
                            state.name));
        }
        return found;
    }

    private String accountKey(BankState state, String identity, String unit) {
        String key = hash(state.country, state.institutionId, identity, unit);
        // A bank can start reporting the actual currency when consent is renewed.
        if (!Remote.UNKNOWN_CURRENCY.equals(unit)) {
            String original =
                    hash(state.country, state.institutionId, identity, Remote.UNKNOWN_CURRENCY);
            if (state.confirmedCurrencies.containsKey(original)) return original;
            for (Remote previous : state.accounts) {
                if (previous.key().equals(original) && previous.currency().equals(unit))
                    return original;
            }
        }
        return key;
    }

    private String sessionAuthorization(BankState state) {
        if (state.session == null
                || state.validUntil == null
                || !state.validUntil.isAfter(Instant.now()))
            throw new BankSyncException(Code.EXPIRED);
        return bearer(state);
    }

    private String accountBase(Remote remote) {
        return API + "/accounts/" + segment(remote.id());
    }

    @Override
    public void discoverAccounts(BankState state, Set<String> linked) {
        if (state.accounts.stream().noneMatch(Remote::needsCurrency)) return;
        String auth = sessionAuthorization(state);
        List<Remote> accounts = new ArrayList<>(state.accounts);
        for (int i = 0; i < accounts.size(); i++) {
            Remote remote = accounts.get(i);
            if (!remote.needsCurrency() || linked.contains(remote.key())) continue;
            try {
                Remote checked = balance(remote, accountBase(remote), auth);
                accounts.set(i, checked);
                if (checked.needsCurrency())
                    state.recordAccountSync(remote.key(), 0, Code.CURRENCY_UNKNOWN);
                else state.accountSyncs.remove(remote.key());
            } catch (BankSyncException ex) {
                if (ex.getCode() == Code.AUTHORIZATION) throw ex;
                state.recordAccountSync(remote.key(), 0, ex.getCode());
                if (ex.getCode() == Code.RATE_LIMIT) break;
            }
        }
        state.replaceAccounts(accounts);
    }

    @Override
    public Snapshot read(BankState state, Map<String, LocalDate> starts, LocalDate today) {
        String authorization = sessionAuthorization(state);
        Map<String, List<Entry>> entries = new HashMap<>();
        Map<String, Code> issues = new HashMap<>();
        List<Remote> updated = new ArrayList<>();
        for (Remote remote : state.accounts) {
            LocalDate start = starts.get(remote.key());
            if (start == null) {
                updated.add(remote);
                continue;
            }
            String base = accountBase(remote);
            Remote checked;
            try {
                checked = checkedBalance(state, remote, base, authorization);
            } catch (BankSyncException ex) {
                if (ex.getCode() != Code.MULTIPLE_CURRENCIES
                        && ex.getCode() != Code.CURRENCY_CONFLICT) throw ex;
                updated.add(remote.withBalance(null, null, false));
                issues.put(remote.key(), ex.getCode());
                continue;
            }
            updated.add(checked);
            Code issue = state.currencyIssue(checked);
            if (issue != null) {
                issues.put(remote.key(), issue);
                continue;
            }
            List<Entry> rows = transactions(base, authorization, start, today);
            if (checked.inferredCurrency()
                    && rows.stream()
                            .anyMatch(
                                    row ->
                                            !Remote.UNKNOWN_CURRENCY.equals(row.currency())
                                                    && !checked.currency().equals(row.currency())))
                issues.put(remote.key(), Code.MULTIPLE_CURRENCIES);
            else entries.put(remote.key(), rows);
        }
        state.replaceAccounts(updated);
        return new Snapshot(entries, false, issues);
    }

    private Remote checkedBalance(BankState state, Remote remote, String base, String auth) {
        try {
            return balance(remote, base, auth);
        } catch (BankSyncException ex) {
            // A failed optional lookup must not defeat an explicit confirmation.
            // Authorization, rate limits and contradictory amounts still stop the read.
            if ((remote.needsCurrency() || remote.inferredCurrency())
                    && state.confirmedCurrencies.containsKey(remote.key())
                    && (ex.getCode() == Code.PROVIDER || ex.getCode() == Code.INVALID_SETUP))
                return remote.withInferredCurrency(Remote.UNKNOWN_CURRENCY);
            throw ex;
        }
    }

    private Remote balance(Remote remote, String base, String auth) {
        JsonNode amounts;
        try {
            amounts =
                    array(http.json("GET", URI.create(base + "/balances"), auth, null), "balances");
        } catch (BankSyncException ex) {
            if (!(remote.needsCurrency() || remote.inferredCurrency())
                    || ex.getCode() == Code.AUTHORIZATION
                    || ex.getCode() == Code.RATE_LIMIT) throw ex;
            String details = detailCurrency(base, auth);
            if (Remote.UNKNOWN_CURRENCY.equals(details)) throw ex;
            return remote.withInferredCurrency(details);
        }
        String unit = balanceCurrency(amounts);
        if (Remote.UNKNOWN_CURRENCY.equals(unit)
                && (remote.needsCurrency() || remote.inferredCurrency()))
            unit = detailCurrency(base, auth);
        if (!remote.needsCurrency()
                && !Remote.UNKNOWN_CURRENCY.equals(unit)
                && !remote.currency().equals(unit))
            throw new BankSyncException(Code.CURRENCY_CONFLICT);
        if (remote.needsCurrency() || remote.inferredCurrency())
            remote = remote.withInferredCurrency(unit);
        if (remote.needsCurrency()) return remote;
        for (String kind : BALANCES) {
            for (JsonNode item : amounts) {
                JsonNode amount = item.path("balance_amount");
                if (kind.equals(text(item, "balance_type"))
                        && remote.currency().equalsIgnoreCase(text(amount, "currency"))) {
                    return remote.withBalance(
                            money(field(amount, "amount")),
                            text(item, "last_change_date_time", "reference_date"),
                            !kind.equals("ITBD") && !kind.equals("CLBD"));
                }
            }
        }
        return remote.withBalance(null, null, false);
    }

    private String balanceCurrency(JsonNode balances) {
        // XXX can also mean a multi-currency account. Inspect all amounts before
        // choosing a preferred balance type, even if a booked balance came first.
        Set<String> units = new HashSet<>();
        for (JsonNode item : balances) {
            String unit = currency(text(item.path("balance_amount"), "currency"));
            if (!Remote.UNKNOWN_CURRENCY.equals(unit)) units.add(unit);
        }
        if (units.size() > 1) throw new BankSyncException(Code.MULTIPLE_CURRENCIES);
        return units.isEmpty() ? Remote.UNKNOWN_CURRENCY : units.iterator().next();
    }

    private String detailCurrency(String base, String auth) {
        JsonNode details = http.json("GET", URI.create(base + "/details"), auth, null);
        return currency(text(details, "currency"));
    }

    private List<Entry> transactions(String base, String auth, LocalDate since, LocalDate today) {
        List<Entry> rows = new ArrayList<>();
        String query =
                base
                        + "/transactions?transaction_status=BOOK&date_from="
                        + since
                        + "&date_to="
                        + today;
        String next = null;
        Set<String> pages = new HashSet<>();
        do {
            String url = query;
            if (next != null) {
                if (!pages.add(next) || pages.size() > 500)
                    throw new BankSyncException(Code.INCOMPLETE);
                url += "&continuation_key=" + URLEncoder.encode(next, StandardCharsets.UTF_8);
            }
            JsonNode response = http.json("GET", URI.create(url), auth, null);
            for (JsonNode tx : array(response, "transactions")) {
                if (!"BOOK".equals(field(tx, "status"))) continue;
                rows.add(transaction(tx));
            }
            next = text(response, "continuation_key");
        } while (next != null);
        return rows;
    }

    private Entry transaction(JsonNode tx) {
        JsonNode amount = tx.path("transaction_amount");
        BigDecimal value = money(field(amount, "amount")).abs();
        boolean debit =
                switch (field(tx, "credit_debit_indicator")) {
                    case "DBIT" -> true;
                    case "CRDT" -> false;
                    default -> throw new BankSyncException(Code.INVALID_DATA);
                };
        String party = text(tx.path(debit ? "creditor" : "debtor"), "name");
        StringJoiner details = new StringJoiner(" ");
        tx.path("remittance_information").forEach(line -> details.add(line.asText()));
        String description =
                details.length() == 0
                        ? text(tx, "additional_information", "reference_number")
                        : details.toString();
        // transaction_id is a temporary details URL identifier, never a deduplication key.
        return new Entry(
                text(tx, "entry_reference"),
                date(field(tx, "booking_date", "value_date", "transaction_date")),
                debit ? value.negate() : value,
                currency(text(amount, "currency")),
                party,
                description,
                text(tx, "note"));
    }

    @Override
    public void disconnect(BankState state) {
        if (state.session != null)
            http.json(
                    "DELETE",
                    URI.create(API + "/sessions/" + segment(state.session)),
                    bearer(state),
                    null);
    }

    private String segment(String value) {
        if (!value.matches("[0-9a-zA-Z_-]+")) throw new BankSyncException(Code.INVALID_DATA);
        return value;
    }

    private String bearer(BankState state) {
        try {
            PrivateKey key =
                    KeyFactory.getInstance("RSA")
                            .generatePrivate(new PKCS8EncodedKeySpec(pkcs8(state.secret)));
            Instant now = Instant.now();
            return "Bearer "
                    + Jwts.builder()
                            .header()
                            .type("JWT")
                            .keyId(state.clientId)
                            .and()
                            .issuer("enablebanking.com")
                            .audience()
                            .single("api.enablebanking.com")
                            .issuedAt(Date.from(now))
                            .expiration(Date.from(now.plusSeconds(300)))
                            .signWith(key, Jwts.SIG.RS256)
                            .compact();
        } catch (GeneralSecurityException | RuntimeException e) {
            throw new BankSyncException(Code.INVALID_SETUP);
        }
    }

    /** Support both OpenSSL PEM formats. Wrap a traditional RSA key as a PKCS#8 PrivateKeyInfo. */
    private byte[] pkcs8(String pem) {
        byte[] key =
                Base64.getDecoder()
                        .decode(pem.replaceAll("-----(BEGIN|END) (RSA )?PRIVATE KEY-----|\\s", ""));
        if (!pem.contains("BEGIN RSA PRIVATE KEY")) return key;
        byte[] header = HexFormat.of().parseHex("020100300d06092a864886f70d01010105000482");
        int length = header.length + 2 + key.length;
        return ByteBuffer.allocate(length + 4)
                .putShort((short) 0x3082)
                .putShort((short) length)
                .put(header)
                .putShort((short) key.length)
                .put(key)
                .array();
    }
}
