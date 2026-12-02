package org.openfinance.config;

import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.core.type.AnnotatedTypeMetadata;

/** Registers SQLite-only infrastructure without opening a database connection. */
public final class SqliteDatabaseCondition implements Condition {
    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
        return isSqliteUrl(context.getEnvironment().getProperty("spring.datasource.url"));
    }

    /**
     * Native images fix bean conditions at build time, so SQLite work also checks the runtime URL.
     */
    public static boolean isSqliteUrl(String databaseUrl) {
        return databaseUrl != null && databaseUrl.startsWith("jdbc:sqlite:");
    }
}
