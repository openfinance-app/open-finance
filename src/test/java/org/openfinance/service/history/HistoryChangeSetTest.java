package org.openfinance.service.history;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class HistoryChangeSetTest {
    @Test
    void oldAssetActionsUseTheSameDefaultsAsTheDatabaseMigration() {
        HistoryPayloadCodec codec = new HistoryPayloadCodec();
        Map<String, String> oldRow = new HashMap<>(Map.of("id", "1", "current_price", "6500"));
        oldRow.put("valuation_recorded_at", null);
        Map<String, String> current = new HashMap<>(oldRow);
        current.put("valuation_mode", "MANUAL");
        current.put("valuation_effective_date", null);
        current.put("automatic_increase", null);
        current.put("depreciation_basis", null);
        current.put("depreciation_rate", null);
        current.put("residual_percent", null);
        current.put("archived_on", null);
        HistoryChangeSet action =
                new HistoryChangeSet(
                        HistoryChangeSet.FORMAT,
                        List.of(
                                new HistoryChangeSet.Change("assets", 1, oldRow, oldRow),
                                new HistoryChangeSet.Change("accounts", 1, null, oldRow)),
                        List.of());
        List<HistoryChangeSet.Change> decoded = codec.read(codec.write(action)).changes();
        assertThat(decoded.getFirst().before()).isEqualTo(current);
        assertThat(decoded.getFirst().after()).isEqualTo(current);
        assertThat(decoded.getLast().after()).isEqualTo(oldRow);
        current.put("valuation_mode", "AUTOMATIC");
        assertThat(HistoryChangeSet.equal(decoded.getFirst().after(), current, false)).isFalse();
    }

    @Test
    void missingArchiveDatesDefaultToNullWhileRecordedArchivesStillConflict() {
        HistoryPayloadCodec codec = new HistoryPayloadCodec();
        Map<String, String> original = Map.of("id", "1");
        Map<String, String> archived = Map.of("id", "1", "archived_on", "2026-03-05");
        for (String table : List.of("assets", "liabilities")) {
            HistoryChangeSet action =
                    new HistoryChangeSet(
                            HistoryChangeSet.FORMAT,
                            List.of(new HistoryChangeSet.Change(table, 1, original, archived)),
                            List.of());
            HistoryChangeSet.Change record = codec.read(codec.write(action)).changes().getFirst();
            assertThat(record.before()).containsEntry("archived_on", null);
            assertThat(record.after()).isEqualTo(archived);
            assertThat(HistoryChangeSet.equal(record.before(), record.after(), false)).isFalse();
        }
    }

    @Test
    void legacyRowsTolerateAnAbsentNullableDeletionMarkerButNotADeletion() {
        Map<String, String> legacy = Map.of("id", "1", "balance", "100");
        Map<String, String> current = new HashMap<>(legacy);
        current.put("deleted_date", null);
        assertThat(HistoryChangeSet.equal(legacy, current, false)).isTrue();
        current.put("deleted_date", "2026-01-01");
        assertThat(HistoryChangeSet.equal(legacy, current, false)).isFalse();
        assertThat(HistoryChangeSet.equal(legacy, current, true)).isFalse();
        current.remove("deleted_date");
        current.put("other", null);
        assertThat(HistoryChangeSet.equal(legacy, current, false)).isFalse();
    }
}
