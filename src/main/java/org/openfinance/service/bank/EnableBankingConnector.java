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
        state.institutionId = institution;
        state.name = institution;
        state.authState = UUID.randomUUID().toString();
        state.started = Instant.now();
        Instant end =
                state.started
                        .plusSeconds(Math.min(duration, 180L * 86400))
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
                        state.authState,
                        "redirect_url",
                        required(request.redirectUri()),
                        "psu_type",
                        "personal");
        JsonNode response =
                http.json("POST", URI.create(API + "/auth"), bearer(state), requestBody);
        String destination = field(response, "url");
        if (!destination.startsWith("https://auth.enablebanking.com/"))
            throw new BankSyncException(Code.INVALID_DATA);
        state.validUntil = end;
        return destination;
    }

    @Override
    public void complete(BankState state, Reply reply) {
        if (state.authState == null
                || !state.authState.equals(reply.state())
                || state.started == null
                || state.started.plusSeconds(1800).isBefore(Instant.now()))
            throw new BankSyncException(Code.AUTHORIZATION);
        JsonNode response =
                http.json(
                        "POST",
                        URI.create(API + "/sessions"),
                        bearer(state),
                        Map.of("code", required(reply.code())));
        List<Remote> found = new ArrayList<>();
        for (JsonNode account : array(response, "accounts")) {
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
            String unit = currency(field(account, "currency"));
            String identity = field(account, "identification_hash");
            found.add(
                    new Remote(
                            hash(state.country, state.institutionId, identity, unit),
                            uid,
                            name,
                            unit,
                            "SVGS".equals(kind) ? AccountType.SAVINGS : AccountType.CHECKING,
                            state.name));
        }
        state.replaceAccounts(found);
        state.session = field(response, "session_id");
        state.authState = null;
        Instant expiry = instant(text(response.path("access"), "valid_until"));
        if (expiry != null) state.validUntil = expiry;
    }

    @Override
    public Snapshot read(BankState state, Map<String, LocalDate> starts, LocalDate today) {
        if (state.session == null
                || state.validUntil == null
                || !state.validUntil.isAfter(Instant.now()))
            throw new BankSyncException(Code.EXPIRED);
        String authorization = bearer(state);
        Map<String, List<Entry>> entries = new HashMap<>();
        List<Remote> updated = new ArrayList<>();
        for (Remote remote : state.accounts) {
            LocalDate start = starts.get(remote.key());
            if (start == null) {
                updated.add(remote);
                continue;
            }
            String base = API + "/accounts/" + segment(remote.id());
            updated.add(balance(remote, base, authorization));
            entries.put(remote.key(), transactions(base, authorization, start, today));
        }
        state.replaceAccounts(updated);
        return new Snapshot(entries);
    }

    private Remote balance(Remote remote, String base, String auth) {
        JsonNode response = http.json("GET", URI.create(base + "/balances"), auth, null);
        JsonNode amounts = array(response, "balances");
        for (String kind : BALANCES) {
            for (JsonNode item : amounts) {
                JsonNode amount = item.path("balance_amount");
                if (kind.equals(text(item, "balance_type"))
                        && remote.currency().equals(text(amount, "currency"))) {
                    return remote.withBalance(
                            money(field(amount, "amount")),
                            text(item, "last_change_date_time", "reference_date"),
                            !kind.equals("ITBD") && !kind.equals("CLBD"));
                }
            }
        }
        return remote.withBalance(null, null, false);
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
                currency(field(amount, "currency")),
                party,
                description,
                null);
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
                            .claim("aud", "api.enablebanking.com")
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
