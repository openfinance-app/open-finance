package org.openfinance.config;

import io.sentry.SentryOptions;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class SentryPrivacyConfiguration {
    // Keep route names and stack traces. Raw requests can carry encryption-session headers.
    @Bean
    SentryOptions.BeforeSendCallback stripErrorRequest() {
        return (event, hint) -> {
            event.setRequest(null);
            event.setUser(null);
            return event;
        };
    }

    @Bean
    SentryOptions.BeforeSendTransactionCallback stripTransactionRequest() {
        return (transaction, hint) -> {
            transaction.setRequest(null);
            transaction.setUser(null);
            return transaction;
        };
    }
}
