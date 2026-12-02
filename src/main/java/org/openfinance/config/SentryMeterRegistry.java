package org.openfinance.config;

import io.micrometer.core.instrument.Clock;
import io.micrometer.core.instrument.Measurement;
import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.Statistic;
import io.micrometer.core.instrument.step.StepMeterRegistry;
import io.micrometer.core.instrument.step.StepRegistryConfig;
import io.sentry.Sentry;
import io.sentry.SentryAttribute;
import io.sentry.SentryAttributes;
import io.sentry.metrics.SentryMetricsParameters;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** Publishes Spring's Micrometer measurements to Sentry using interval deltas for counters. */
@Component
public class SentryMeterRegistry extends StepMeterRegistry {

    public SentryMeterRegistry(
            @Value("${management.sentry.metrics.export.step:1m}") Duration step) {
        super(new ExportConfig(step), Clock.SYSTEM);
    }

    private record ExportConfig(Duration step) implements StepRegistryConfig {
        @Override
        public String prefix() {
            return "sentry";
        }

        @Override
        public String get(String key) {
            return null;
        }
    }

    @EventListener(ApplicationReadyEvent.class)
    public void startPublishing() {
        if (Sentry.isEnabled()) {
            start();
        }
    }

    @Override
    protected TimeUnit getBaseTimeUnit() {
        return TimeUnit.SECONDS;
    }

    @Override
    protected void publish() {
        if (Sentry.isEnabled()) {
            getMeters().forEach(this::publishMeter);
        }
    }

    private void publishMeter(Meter meter) {
        Meter.Id id = meter.getId();
        SentryAttributes attributes = SentryAttributes.of();
        id.getTags()
                .forEach(
                        tag ->
                                attributes.add(
                                        SentryAttribute.stringAttribute(
                                                tag.getKey(), tag.getValue())));
        SentryMetricsParameters parameters = SentryMetricsParameters.create(attributes);

        for (Measurement measurement : meter.measure()) {
            double value = measurement.getValue();
            if (!Double.isFinite(value)) {
                continue;
            }
            Statistic statistic = measurement.getStatistic();
            String name = id.getName();
            if (statistic != Statistic.VALUE && id.getType() != Meter.Type.COUNTER) {
                name += "." + statistic.getTagValueRepresentation();
            }
            String unit = id.getBaseUnit();
            if ((statistic == Statistic.COUNT && id.getType() != Meter.Type.COUNTER)
                    || statistic == Statistic.ACTIVE_TASKS) {
                unit = null;
            } else if ("seconds".equals(unit)) {
                unit = "second";
            } else if ("bytes".equals(unit)) {
                unit = "byte";
            }
            if (statistic == Statistic.COUNT
                    || statistic == Statistic.TOTAL
                    || statistic == Statistic.TOTAL_TIME) {
                Sentry.metrics().count(name, value, unit, parameters);
            } else {
                Sentry.metrics().gauge(name, value, unit, parameters);
            }
        }
    }
}
