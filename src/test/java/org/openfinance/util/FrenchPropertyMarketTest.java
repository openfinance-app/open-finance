package org.openfinance.util;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.entity.PropertyType;
import org.openfinance.entity.RealEstateProperty;

class FrenchPropertyMarketTest {
    private RealEstateProperty home(String address) {
        return RealEstateProperty.builder()
                .address(address)
                .propertyType(PropertyType.RESIDENTIAL)
                .currency("EUR")
                .build();
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "Paris | 010567078",
                "16 avenue du Parc, 92000 Nanterre, FR | 010567034",
                "69003 Lyon | 010567130",
                "Lyon 69003 | 010567130",
                "8 rue de Lyon, Paris | 010567078",
                "LILLE, France | 010567124",
                "15 rue du Port, 83200 Toulon | 010567112",
                "Bordeaux | 010567072",
                "France métropolitaine | 010567058",
                "97400 Saint-Denis, France | 010567118",
                "France | 010567118"
            })
    void matchesPublishedAreas(String address, String expected) {
        assertThat(FrenchPropertyMarket.series(home(address))).isEqualTo(expected);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "69003",
                "23 rue de Paris",
                "5 rue de France",
                "75001 Lyon",
                "Paris, Texas, USA",
                "Rue de Paris, 10000 Berlin, Germany",
                "10115 Berlin",
                "15 rue du Port, 1000 Bruxelles",
                "97600 Mamoudzou, France",
                "98000 Monaco"
            })
    void avoidsUnsupportedAndAmbiguousAddresses(String address) {
        assertThat(FrenchPropertyMarket.series(home(address))).isNull();
    }

    @Test
    void appliesOnlyToHomesValuedInEuros() {
        RealEstateProperty property = home("Lyon, France");
        property.setPropertyType(PropertyType.COMMERCIAL);
        assertThat(FrenchPropertyMarket.series(property)).isNull();
        property.setPropertyType(PropertyType.RESIDENTIAL);
        property.setCurrency("USD");
        assertThat(FrenchPropertyMarket.series(property)).isNull();
    }
}
