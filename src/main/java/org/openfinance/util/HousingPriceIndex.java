package org.openfinance.util;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Collections;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.stream.Collectors;

/** Published observations only. A value becomes effective at the end of its reference quarter. */
public record HousingPriceIndex(
        String code, LocalDate published, NavigableMap<LocalDate, BigDecimal> observations) {
    public HousingPriceIndex {
        if (!code.matches("[0-9]{9}")
                || observations.isEmpty()
                || observations.lastKey().isAfter(published))
            throw new IllegalArgumentException("Invalid housing price series");
        LocalDate expected = observations.firstKey();
        for (Map.Entry<LocalDate, BigDecimal> entry : observations.entrySet()) {
            if (!entry.getKey().equals(expected)
                    || expected.getMonthValue() % 3 != 0
                    || expected.getDayOfMonth() != expected.lengthOfMonth()
                    || entry.getValue().signum() <= 0)
                throw new IllegalArgumentException("Invalid quarterly observation");
            expected = nextQuarter(expected);
        }
        observations = Collections.unmodifiableNavigableMap(new TreeMap<>(observations));
    }

    private static LocalDate nextQuarter(LocalDate date) {
        return YearMonth.from(date).plusMonths(3).atEndOfMonth();
    }

    /** The same compact format is used in the offline catalogue and each encrypted period. */
    public String encode() {
        return code
                + ","
                + published
                + ","
                + observations.firstKey()
                + ","
                + observations.values().stream()
                        .map(BigDecimal::toPlainString)
                        .collect(Collectors.joining(","));
    }

    public static HousingPriceIndex parse(String csv) {
        String[] parts = csv.split(",");
        LocalDate date = LocalDate.parse(parts[2]);
        NavigableMap<LocalDate, BigDecimal> values = new TreeMap<>();
        for (int i = 3; i < parts.length; i++) {
            values.put(date, new BigDecimal(parts[i]));
            date = nextQuarter(date);
        }
        return new HousingPriceIndex(parts[0], LocalDate.parse(parts[1]), values);
    }

    public boolean supersedes(HousingPriceIndex previous) {
        return code.equals(previous.code)
                && published.isAfter(previous.published)
                && !observations.firstKey().isAfter(previous.observations.firstKey())
                && !observations.lastKey().isBefore(previous.observations.lastKey());
    }
}
