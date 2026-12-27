package org.openfinance.config;

import db.migration.V102__remaining_exact_decimals;
import db.migration.V95__plaintext_decimal_storage;
import db.migration.V96__catalog_currency_codes;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import java.lang.annotation.Annotation;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.hibernate.community.dialect.SQLiteDialect;
import org.hibernate.dialect.PostgreSQLDialect;
import org.openfinance.dto.ImportSourceFile;
import org.openfinance.dto.SkroogeImportMetadata;
import org.openfinance.service.CountryBorrowingRates;
import org.openfinance.service.ai.ChatInput;
import org.openfinance.service.ai.FinancialFact;
import org.openfinance.service.history.HistoryChangeSet;
import org.openfinance.validation.ValidAccountType;
import org.openfinance.validation.ValidCurrency;
import org.openfinance.validation.ValidPassword;
import org.openfinance.validator.ValidTimezone;
import org.springframework.aot.hint.MemberCategory;
import org.springframework.aot.hint.RuntimeHints;
import org.springframework.aot.hint.RuntimeHintsRegistrar;
import org.springframework.aot.hint.TypeReference;
import org.springframework.aot.hint.annotation.RegisterReflectionForBinding;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.flyway.FlywayConfigurationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.ImportRuntimeHints;
import org.springframework.core.NativeDetector;

@Configuration(proxyBeanMethods = false)
@ImportRuntimeHints({NativeImageConfiguration.Hints.class, AttachmentNativeHints.class})
@RegisterReflectionForBinding({
    CountryBorrowingRates.Rates.class,
    HistoryChangeSet.class,
    // Import sessions store these values in a Map<String, Object>.
    ImportSourceFile.class,
    SkroogeImportMetadata.class,
    ChatInput.Turn.class,
    FinancialFact.class
})
class NativeImageConfiguration {

    @Bean
    FlywayConfigurationCustomizer sqliteNativeMigrations(
            @Value("${spring.datasource.url:}") String databaseUrl) {
        return configuration -> {
            // Flyway discovers these classes on the JVM, but cannot scan them in a native image.
            if (NativeDetector.inNativeImage()
                    && SqliteDatabaseCondition.isSqliteUrl(databaseUrl)) {
                configuration.javaMigrations(
                        new V95__plaintext_decimal_storage(),
                        new V96__catalog_currency_codes(),
                        new V102__remaining_exact_decimals());
            }
        };
    }

    static class Hints implements RuntimeHintsRegistrar {
        @Override
        public void registerHints(RuntimeHints hints, ClassLoader classLoader) {
            // Spring Boot registers Flyway's default db/migration directory automatically.
            hints.resources().registerPattern("db/postgresql-migration/*.sql");
            hints.resources().registerPattern("db/scripts/*.sql");
            hints.resources().registerPattern("borrowing-rates.json");
            hints.resources().registerPattern("currency-pegs.json");
            hints.resources().registerPattern("insee-housing.csv");
            hints.resources().registerPattern("i18n/messages*.properties");
            hints.resources().registerPattern("ValidationMessages*.properties");
            hints.resources().registerResourceBundle("i18n.messages");
            hints.resources().registerResourceBundle("ValidationMessages");
            hints.reflection()
                    .registerType(SQLiteDialect.class, MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS);
            hints.reflection()
                    .registerType(org.sqlite.JDBC.class, MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS);
            hints.reflection()
                    .registerType(
                            PostgreSQLDialect.class, MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS);
            // PostgreSQL's Hibernate multi-ID loader allocates arrays of each entity ID type.
            for (Class<?> idArray : List.of(Long[].class, String[].class, UUID[].class)) {
                hints.reflection().registerType(idArray, MemberCategory.UNSAFE_ALLOCATED);
            }
            // The six @Scheduled cron expressions invoke effectiveCron through SpEL.
            hints.reflection()
                    .registerType(
                            SchedulerProperties.SchedulerConfig.class,
                            MemberCategory.INVOKE_PUBLIC_METHODS);

            // LangChain4j builds the configured Ollama assistant with a JDK proxy.
            TypeReference assistant =
                    TypeReference.of("org.openfinance.service.ai.OllamaAIProvider$Assistant");
            hints.proxies().registerJdkProxy(assistant);
            hints.reflection().registerType(assistant, MemberCategory.INVOKE_PUBLIC_METHODS);
            // The RSS cache key evaluates Locale.language through Spring Expression Language.
            hints.reflection().registerType(Locale.class, MemberCategory.INVOKE_PUBLIC_METHODS);
            registerCacheFactories(hints);
            registerConstraints(hints);
            registerJwtTypes(hints);
        }

        private void registerCacheFactories(RuntimeHints hints) {
            // Caffeine 3.2 selects cache and node factories by size, expiry policy, and statistics.
            for (String name : List.of("SSMSA", "SSMSW", "SSSMSW", "PSAMS", "PSWMS")) {
                hints.reflection()
                        .registerType(
                                TypeReference.of("com.github.benmanes.caffeine.cache." + name),
                                MemberCategory.DECLARED_FIELDS,
                                MemberCategory.INVOKE_DECLARED_CONSTRUCTORS);
            }
        }

        private void registerConstraints(RuntimeHints hints) {
            for (Class<? extends Annotation> constraint :
                    List.of(
                            ValidPassword.class,
                            ValidCurrency.class,
                            ValidAccountType.class,
                            ValidTimezone.class)) {
                hints.reflection().registerType(constraint, MemberCategory.INVOKE_PUBLIC_METHODS);
                for (Class<? extends ConstraintValidator<?, ?>> validator :
                        constraint.getAnnotation(Constraint.class).validatedBy()) {
                    hints.reflection()
                            .registerType(
                                    validator,
                                    MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS,
                                    MemberCategory.INVOKE_PUBLIC_METHODS);
                }
            }
        }

        private void registerJwtTypes(RuntimeHints hints) {
            // JJWT's API loads its runtime-only implementation and algorithm registries by name.
            for (String name :
                    List.of(
                            "DefaultJwtBuilder",
                            "DefaultJwtParserBuilder",
                            "DefaultClaimsBuilder",
                            "DefaultJwtHeaderBuilder",
                            "io.StandardCompressionAlgorithms",
                            "security.StandardSecureDigestAlgorithms",
                            "security.StandardKeyAlgorithms",
                            "security.StandardKeyOperations",
                            "security.StandardEncryptionAlgorithms")) {
                hints.reflection()
                        .registerType(
                                TypeReference.of("io.jsonwebtoken.impl." + name),
                                MemberCategory.INVOKE_PUBLIC_CONSTRUCTORS);
            }
            hints.reflection()
                    .registerType(
                            TypeReference.of("io.jsonwebtoken.impl.security.KeysBridge"),
                            MemberCategory.INVOKE_PUBLIC_METHODS);
        }
    }
}
