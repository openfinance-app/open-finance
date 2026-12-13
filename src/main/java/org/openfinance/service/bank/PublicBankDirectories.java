package org.openfinance.service.bank;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.openfinance.dto.BankApi.Discovery;
import org.openfinance.dto.BankApi.Listing;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.springframework.stereotype.Component;

/** Public institution information only. Never accepts an upstream URL, a token or a user ID. */
@Component
@RequiredArgsConstructor
class PublicBankDirectories {
    private static final int LIMIT = 100;
    private static final Pattern MARKETS =
            Pattern.compile("countryAvailability:[^{}]*\\{([^{}]+)\\}");
    private static final Pattern STATUS = Pattern.compile("([A-Z]{2}):\"(live|waitlist|off)\"");
    private static final Pattern FOUND = Pattern.compile("([\\d,]+) found:");
    private static final Pattern FILTER = Pattern.compile("[^\\p{L}\\p{Nd}]");
    private static final Pattern PORTAL =
            Pattern.compile("(?i)^https?://((?:[a-z0-9-]+\\.)+[a-z0-9-]+)(?=[:/?#]|$)");
    private static final Pattern UNSAFE =
            Pattern.compile("[\\p{Cc}<>\\u202a-\\u202e\\u2066-\\u2069]");
    private static final String SOPHTRON = "window.SOPHTRON_DIRECTORY=";
    private final BankHttp http;
    private final ObjectMapper json;

    // Only shared public lists are cached. Names typed by a user and signed responses never are.
    private final Cache<String, List<Listing>> catalogs =
            Caffeine.newBuilder().expireAfterWrite(Duration.ofHours(1)).maximumSize(32).build();
    private final Cache<String, Map<String, String>> availability =
            Caffeine.newBuilder().expireAfterWrite(Duration.ofHours(1)).maximumSize(1).build();

    Discovery enable(String term, String country) {
        if (country == null) return new Discovery(List.of(), true);
        List<Listing> rows =
                catalogs.get(
                        country,
                        code -> {
                            String url =
                                    "https://auth.enablebanking.com/api/aspsps?sandbox=false&country="
                                            + code
                                            + "&psu_type=personal&service=AIS";
                            return enableRows(array(get(url), "aspsps"), code);
                        });
        return matching(rows, term, true);
    }

    Discovery filterEnable(JsonNode rows, String term) {
        return matching(enableRows(rows, null), term, false);
    }

    private List<Listing> enableRows(JsonNode rows, String country) {
        List<Listing> banks = new ArrayList<>();
        for (JsonNode row : rows) {
            String code = country(row.path("country").asText(""));
            if (country != null && !code.equals(country)) throw invalid();
            banks.add(
                    new Listing(
                            row.path("name").asText(""),
                            code,
                            null,
                            null,
                            row.path("beta").asBoolean()));
        }
        return banks;
    }

    Discovery bankSync(String term) {
        JsonNode response =
                get("https://banksync.io/api/banks?page=1&limit=100&search=" + encode(term));
        JsonNode rows = array(response, "banks");
        int total = response.path("totalDocs").asInt(-1);
        if (rows.size() != Math.min(total, LIMIT)) throw invalid();
        if (total == 0) return new Discovery(List.of(), false);
        Map<String, String> countries = availability.get("banksync", key -> bankMarkets());
        List<Listing> banks = new ArrayList<>();
        for (JsonNode row : rows) {
            String code = country(row.path("countryCode").asText(""));
            if (!countries.containsKey(code)) throw invalid();
            if (!"live".equals(countries.get(code))) continue;
            String name = row.path("name").asText("").replaceFirst("(?i) - https?://.*$", "");
            banks.add(new Listing(name, code, null, null, false));
        }
        return results(banks, total > LIMIT);
    }

    private Map<String, String> bankMarkets() {
        String page = http.directory(URI.create("https://banksync.io/banks"));
        Matcher config = MARKETS.matcher(page);
        if (!config.find()) throw invalid();
        Matcher states = STATUS.matcher(config.group(1));
        Map<String, String> countries = new HashMap<>();
        while (states.find()) countries.put(states.group(1), states.group(2));
        if (countries.isEmpty()) throw invalid();
        return countries;
    }

    Discovery lunchFlow(String term) {
        JsonNode rows =
                array(
                        get(
                                "https://www.lunchflow.app/api/public/institutions?search="
                                        + encode(term)),
                        "institutions");
        Set<Listing> banks = new LinkedHashSet<>();
        for (JsonNode row : rows) {
            String name = row.path("name").asText("").replaceFirst(" \\[[\\da-fA-F]{6,}\\]$", "");
            Set<String> countries = new LinkedHashSet<>();
            if (!row.path("countries").isNull()) {
                for (JsonNode code : array(row, "countries"))
                    countries.add(country(code.asText("")));
            }
            if (countries.isEmpty() || countries.equals(Set.of("US", "CA"))) {
                banks.add(
                        new Listing(
                                name,
                                null,
                                null,
                                countries.isEmpty() ? "UNKNOWN" : "US_CA",
                                false));
            } else {
                for (String code : countries) banks.add(new Listing(name, code, null, null, false));
            }
            if (banks.size() > LIMIT) break;
        }
        return results(banks, rows.size() >= 5000);
    }

    Discovery simpleFin(String term) {
        String html =
                http.directory(
                        URI.create(
                                "https://beta-bridge.simplefin.org/search-institutions?query="
                                        + encode(term)));
        Document page = Jsoup.parse(html);
        // The same page contains an unrelated table of unsupported institutions.
        List<Element> names = page.select("div.result > span.name");
        if (names.isEmpty() && page.text().contains("No institutions found matching that name.")) {
            return new Discovery(List.of(), false);
        }
        Matcher found = FOUND.matcher(page.text());
        if (!found.find() || Integer.parseInt(found.group(1).replace(",", "")) != names.size())
            throw invalid();
        return results(
                names.stream()
                        .map(el -> new Listing(el.text(), null, null, "US_CA", false))
                        .toList(),
                false);
    }

    Discovery sophtron(String term) {
        return matching(catalogs.get("sophtron", key -> sophtronRows()), term, false);
    }

    private List<Listing> sophtronRows() {
        String body =
                http.directory(
                                URI.create(
                                        "https://sophtron.com/supported-institutions/assets/institutions-data.js"))
                        .strip();
        if (!body.startsWith(SOPHTRON)) throw invalid();
        // This resource is a JSON literal assigned to a global. Do not execute provider code.
        JsonNode data =
                parse(
                        body.substring(
                                SOPHTRON.length(),
                                body.endsWith(";") ? body.length() - 1 : body.length()));
        int expected = -1;
        for (JsonNode category : array(data, "categories")) {
            if ("bank".equals(category.path("slug").asText()))
                expected = category.path("count").asInt(-1);
        }
        List<Listing> banks = new ArrayList<>();
        JsonNode records = array(data, "records");
        if (records.size() != data.path("total").asInt(-1)) throw invalid();
        for (JsonNode row : records) {
            if (!"bank".equals(row.path(3).asText())) continue;
            // Some portal paths contain unescaped percent signs. Only the domain is relevant.
            Matcher portal = PORTAL.matcher(row.path(2).asText());
            if (!portal.find()) throw invalid();
            String host = portal.group(1);
            banks.add(
                    new Listing(
                            row.path(1).asText(""),
                            null,
                            host.toLowerCase(Locale.ROOT),
                            null,
                            false));
        }
        if (expected <= 0 || banks.size() != expected) throw invalid();
        return banks;
    }

    private static String key(String value) {
        return FILTER.matcher(
                        Normalizer.normalize(value, Normalizer.Form.NFKD).toLowerCase(Locale.ROOT))
                .replaceAll("");
    }

    private static Discovery matching(List<Listing> banks, String term, boolean limited) {
        String query = key(term);
        return results(
                banks.stream()
                        .filter(bank -> key(bank.name()).contains(query))
                        .sorted(
                                Comparator.comparingInt(
                                        bank ->
                                                key(bank.name()).equals(query)
                                                        ? 0
                                                        : key(bank.name()).startsWith(query)
                                                                ? 1
                                                                : 2))
                        .limit(LIMIT + 1L)
                        .toList(),
                limited);
    }

    static Discovery results(Collection<Listing> rows, boolean limited) {
        Set<Listing> distinct = new LinkedHashSet<>();
        for (Listing bank : rows) {
            String name = bank.name().strip();
            if (name.isBlank()
                    || name.length() > 120
                    || name.contains("://")
                    || UNSAFE.matcher(name).find()) throw invalid();
            distinct.add(
                    new Listing(name, bank.country(), bank.domain(), bank.region(), bank.beta()));
            if (distinct.size() > LIMIT) break;
        }
        return new Discovery(
                distinct.stream().limit(LIMIT).toList(), limited || distinct.size() > LIMIT);
    }

    private JsonNode get(String url) {
        return parse(http.directory(URI.create(url)));
    }

    private JsonNode parse(String body) {
        try {
            return json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(body);
        } catch (JsonProcessingException ex) {
            throw invalid();
        }
    }

    private static String country(String code) {
        if (!code.matches("[A-Z]{2}")) throw invalid();
        return code.equals("UK") ? "GB" : code;
    }

    private static String encode(String term) {
        return URLEncoder.encode(term, StandardCharsets.UTF_8);
    }

    private static JsonNode array(JsonNode obj, String field) {
        if (!obj.path(field).isArray()) throw invalid();
        return obj.get(field);
    }

    private static BankSyncException invalid() {
        return new BankSyncException(Code.INVALID_DATA);
    }
}
