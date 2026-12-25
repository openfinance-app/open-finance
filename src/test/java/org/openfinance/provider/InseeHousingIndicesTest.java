package org.openfinance.provider;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.NavigableMap;
import java.util.TreeMap;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.openfinance.util.HousingPriceIndex;
import org.xml.sax.SAXParseException;

class InseeHousingIndicesTest {
    private static final String REGION = "010567130";
    private InseeHousingIndices indices;
    private HousingPriceIndex original;
    private LocalDate released;

    @BeforeEach
    void loadCatalogue() throws IOException {
        indices = new InseeHousingIndices(false);
        original = indices.find(REGION);
        released = original.published().plusMonths(3);
    }

    @Test
    void offlineUsesOnlyObservedPricesAndRoundTripsEachQuarter() {
        indices.refresh();
        assertThat(HousingPriceIndex.parse(original.encode())).isEqualTo(original);
        assertThat(original.observations().get(LocalDate.of(2021, 6, 30)))
                .isEqualByComparingTo("125.3");
        assertThat(original.observations().get(LocalDate.of(2022, 9, 30)))
                .isEqualByComparingTo("139.7");
        assertThat(indices.find("000000000")).isNull();
        assertThat(indices.find(null)).isNull();
    }

    @Test
    void acceptsNewPublicationsOnlyAfterReleaseAndKeepsSavedPeriodsImmutable() throws Exception {
        NavigableMap<LocalDate, BigDecimal> prices = new TreeMap<>(original.observations());
        LocalDate quarter = YearMonth.from(prices.lastKey()).plusMonths(3).atEndOfMonth();
        prices.put(quarter, new BigDecimal("145.2"));
        byte[] response = fixture(prices);
        indices.merge(response, released.minusDays(1));
        assertThat(indices.find(REGION)).isSameAs(original);
        indices.merge(response, released);
        HousingPriceIndex updated = indices.find(REGION);
        assertThat(updated.supersedes(original)).isTrue();
        assertThat(updated.observations()).isEqualTo(prices);
        assertThat(original.observations()).doesNotContainKey(quarter);
        assertThat(indices.find("010567078")).isNotNull();
    }

    @Test
    void partialBrokenOrUntrustedObservationsCannotDisplaceReliableData() throws Exception {
        NavigableMap<LocalDate, BigDecimal> prices = new TreeMap<>(original.observations());
        prices.pollFirstEntry();
        indices.merge(fixture(prices), released);
        assertThat(indices.find(REGION)).isSameAs(original);
        prices.remove(LocalDate.of(2021, 6, 30));
        assertThatThrownBy(() -> indices.merge(fixture(prices), released))
                .isInstanceOf(IllegalArgumentException.class);
        prices.put(LocalDate.of(2021, 6, 30), BigDecimal.ZERO);
        assertThatThrownBy(() -> indices.merge(fixture(prices), released))
                .isInstanceOf(IllegalArgumentException.class);
        byte[] doctype = "<!DOCTYPE Data><Data/>".getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(() -> indices.merge(doctype, released))
                .isInstanceOf(SAXParseException.class);
        assertThat(indices.find(REGION)).isSameAs(original);
    }

    private byte[] fixture(NavigableMap<LocalDate, BigDecimal> prices) {
        StringBuilder xml =
                new StringBuilder(
                        "<Data><Series IDBANK=\""
                                + REGION
                                + "\" LAST_UPDATE=\""
                                + released
                                + "\" FREQ=\"T\">");
        prices.descendingMap()
                .forEach(
                        (date, price) ->
                                xml.append("<Obs TIME_PERIOD=\"")
                                        .append(date.getYear())
                                        .append("-Q")
                                        .append(date.getMonthValue() / 3)
                                        .append("\" OBS_VALUE=\"")
                                        .append(price)
                                        .append("\"/>"));
        return xml.append("</Series></Data>").toString().getBytes(StandardCharsets.UTF_8);
    }
}
