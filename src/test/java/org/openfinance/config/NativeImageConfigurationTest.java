package org.openfinance.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.aot.hint.predicate.RuntimeHintsPredicates.resource;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.aot.hint.RuntimeHints;

class NativeImageConfigurationTest {

    @ParameterizedTest
    @ValueSource(strings = {"borrowing-rates.json", "currency-pegs.json", "insee-housing.csv"})
    @DisplayName("The native image includes the offline catalogues used at startup")
    void registersOfflineCatalogue(String catalogue) {
        ClassLoader loader = NativeImageConfiguration.class.getClassLoader();
        RuntimeHints hints = new RuntimeHints();
        new NativeImageConfiguration.Hints().registerHints(hints, loader);

        assertThat(loader.getResource(catalogue))
                .as("Classpath resource %s", catalogue)
                .isNotNull();
        assertThat(hints)
                .as("Native resource %s", catalogue)
                .matches(resource().forResource(catalogue));
    }
}
