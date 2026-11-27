package org.openfinance.service;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/** The installation's borrowing assumptions, loaded once from an ISO country-code keyed file. */
@Component
public class CountryBorrowingRates {
    public record Rates(
            @JsonProperty("personal-loan-rate-percent") BigDecimal personalLoan,
            @JsonProperty("mortgage-rate-percent") BigDecimal mortgage) {
        public Rates {
            if ((personalLoan == null && mortgage == null)
                    || (personalLoan != null && personalLoan.signum() < 0)
                    || (mortgage != null && mortgage.signum() < 0)) {
                throw new IllegalArgumentException(
                        "Provide at least one rate and use nonnegative percentages");
            }
        }
    }

    private final Map<String, Rates> countries;

    public CountryBorrowingRates(
            @Value(
                            "${application.business-rules.debt-to-income.country-rates-file:classpath:borrowing-rates.json}")
                    Resource file)
            throws IOException {
        try (InputStream input = file.getInputStream()) {
            Map<String, Rates> entries =
                    new ObjectMapper().readValue(input, new TypeReference<>() {});
            for (String code : entries.keySet()) {
                if (!code.matches("[A-Z]{2}") || entries.get(code) == null) {
                    throw new IllegalArgumentException(
                            "Invalid country entry in " + file + ": " + code);
                }
            }
            countries = Map.copyOf(entries);
        }
    }

    public Optional<Rates> forCountry(String country) {
        return country == null
                ? Optional.empty()
                : Optional.ofNullable(countries.get(country.strip().toUpperCase(Locale.ROOT)));
    }
}
