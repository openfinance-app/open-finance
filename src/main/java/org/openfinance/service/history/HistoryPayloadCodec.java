package org.openfinance.service.history;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Null columns must be retained, independently of the HTTP mapper's inclusion policy. */
@Component
public class HistoryPayloadCodec {
    private final ObjectMapper mapper = new ObjectMapper();

    public String write(HistoryChangeSet state) {
        try {
            return mapper.writeValueAsString(state);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Cannot capture reversible action", exception);
        }
    }

    public HistoryChangeSet read(String json) {
        try {
            HistoryChangeSet state = mapper.readValue(json, HistoryChangeSet.class);
            for (HistoryChangeSet.Change change : state.changes()) {
                applyMigrationDefaults(change.table(), change.before());
                applyMigrationDefaults(change.table(), change.after());
            }
            return state;
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Cannot read reversible action", exception);
        }
    }

    /** Mirror nullable migration additions without relaxing exact undo checks on later changes. */
    private void applyMigrationDefaults(String table, Map<String, String> row) {
        if (row == null) return;
        if ("transactions".equals(table) || "transactions_archive".equals(table)) {
            row.putIfAbsent("transfer_unit_rate", null);
            row.putIfAbsent("transfer_fee", null);
            row.putIfAbsent("transfer_rate_source", null);
            return;
        }
        if (table.equals("assets") || table.equals("liabilities"))
            row.putIfAbsent("archived_on", null);
        if ("real_estate_value_history".equals(table)) {
            row.putIfAbsent("market_index", null);
            row.putIfAbsent("holding_origin", null);
            return;
        }
        if ("assets".equals(table)) {
            applyLegacyValuationDefaults(row);
            if (!row.containsKey("valuation_mode")) return;
            row.putIfAbsent("depreciation_basis", null);
        } else if (!"physical_asset_valuations".equals(table)) return;
        row.putIfAbsent("depreciation_rate", null);
        row.putIfAbsent("residual_percent", null);
    }

    /**
     * Mirror V133 for encrypted asset snapshots that predate all three columns. The state store
     * still checks every column and value, including any subsequent change to the valuation.
     */
    private void applyLegacyValuationDefaults(Map<String, String> row) {
        if (row == null
                || !row.containsKey("valuation_recorded_at")
                || row.containsKey("valuation_mode")
                || row.containsKey("valuation_effective_date")
                || row.containsKey("automatic_increase")) return;
        row.put("valuation_mode", "MANUAL");
        row.put("valuation_effective_date", null);
        row.put("automatic_increase", null);
    }
}
