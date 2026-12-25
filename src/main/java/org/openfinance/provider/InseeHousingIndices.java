package org.openfinance.provider;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.util.HousingPriceIndex;
import org.openfinance.util.ReportingClock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * Notaires–INSEE published price indices for existing dwellings. Always fetch the entire public
 * catalogue in a single request. No user address, area selection or amount leaves the server.
 */
@Component
@Slf4j
public class InseeHousingIndices {
    private static final String ENDPOINT = "https://bdm.insee.fr/series/sdmx/data/SERIES_BDM/";
    private volatile Map<String, HousingPriceIndex> catalogue;
    private final boolean online;
    private LocalDate checked;

    public InseeHousingIndices(@Value("${app.property-indices.online:true}") boolean online)
            throws IOException {
        this.online = online;
        Map<String, HousingPriceIndex> initial = new TreeMap<>();
        try (BufferedReader reader =
                new BufferedReader(
                        new InputStreamReader(
                                new ClassPathResource("insee-housing.csv").getInputStream(),
                                StandardCharsets.UTF_8))) {
            reader.lines()
                    .filter(line -> !line.isBlank() && !line.startsWith("#"))
                    .map(HousingPriceIndex::parse)
                    .forEach(index -> initial.put(index.code(), index));
        }
        catalogue = Map.copyOf(initial);
    }

    public HousingPriceIndex find(String code) {
        return code == null ? null : catalogue.get(code);
    }

    /** Called outside write transactions, only for users who opted in to market valuation. */
    public synchronized void refresh() {
        LocalDate today = ReportingClock.today();
        if (!online || checked != null && !today.isAfter(checked)) return;
        checked = today;
        try {
            String codes = String.join("+", catalogue.keySet().stream().sorted().toList());
            byte[] bytes =
                    WebClient.builder()
                            .codecs(config -> config.defaultCodecs().maxInMemorySize(512 * 1024))
                            .build()
                            .get()
                            .uri(URI.create(ENDPOINT + codes))
                            .retrieve()
                            .bodyToMono(byte[].class)
                            .block(Duration.ofSeconds(8));
            if (bytes != null) merge(bytes, today);
        } catch (Exception e) {
            log.warn("INSEE price update unavailable. Retaining saved quarterly observations.", e);
        }
    }

    void merge(byte[] bytes, LocalDate today) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        NodeList series =
                factory.newDocumentBuilder()
                        .parse(new ByteArrayInputStream(bytes))
                        .getElementsByTagName("Series");
        Map<String, HousingPriceIndex> next = new TreeMap<>(catalogue);
        for (int i = 0; i < series.getLength(); i++) {
            Element item = (Element) series.item(i);
            String code = item.getAttribute("IDBANK");
            if (!next.containsKey(code) || !"T".equals(item.getAttribute("FREQ"))) continue;
            LocalDate published = LocalDate.parse(item.getAttribute("LAST_UPDATE"));
            if (published.isAfter(today) || !published.isAfter(next.get(code).published()))
                continue;
            HousingPriceIndex update = read(code, published, item);
            if (update.supersedes(next.get(code))) next.put(code, update);
        }
        catalogue = Map.copyOf(next);
    }

    private HousingPriceIndex read(String code, LocalDate published, Element item) {
        NavigableMap<LocalDate, BigDecimal> values = new TreeMap<>();
        NodeList observations = item.getElementsByTagName("Obs");
        for (int i = 0; i < observations.getLength(); i++) {
            Element observation = (Element) observations.item(i);
            String period = observation.getAttribute("TIME_PERIOD");
            String raw = observation.getAttribute("OBS_VALUE");
            if (!period.matches("[0-9]{4}-Q[1-4]") || !raw.matches("[0-9]{1,5}([.][0-9]{1,6})?"))
                throw new IllegalArgumentException("Invalid housing price observation");
            LocalDate end =
                    YearMonth.of(
                                    Integer.parseInt(period.substring(0, 4)),
                                    3 * Integer.parseInt(period.substring(6)))
                            .atEndOfMonth();
            if (values.put(end, new BigDecimal(raw)) != null)
                throw new IllegalArgumentException("Repeated housing price quarter");
        }
        return new HousingPriceIndex(code, published, values);
    }
}
