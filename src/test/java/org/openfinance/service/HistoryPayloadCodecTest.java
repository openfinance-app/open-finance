package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.openfinance.service.history.HistoryChangeSet;
import org.openfinance.service.history.HistoryPayloadCodec;

class HistoryPayloadCodecTest {
    private final HistoryPayloadCodec codec = new HistoryPayloadCodec();

    @Test
    void preservesBothLegacyAndExplicitValuationOriginsForUndo() {
        HistoryChangeSet state =
                codec.read(
                        """
                {"format":1,"changes":[{"table":"real_estate_value_history","id":13,
                "before":{"id":"13"},"after":{"id":"13","holding_origin":"POSITION"}}],"guards":[]}
                """);
        assertThat(state.changes().getFirst().before()).containsEntry("holding_origin", null);
        assertThat(state.changes().getFirst().after()).containsEntry("holding_origin", "POSITION");
        assertThat(codec.read(codec.write(state))).isEqualTo(state);
    }

    @Test
    void mirrorsNewTransferColumnsForUndoWithoutLosingExistingExecutions() {
        for (String table : List.of("transactions", "transactions_archive")) {
            HistoryChangeSet state =
                    codec.read(
                            """
            {"format":1,"changes":[{"table":"%s","id":9,
            "before":{"id":"9"},"after":{"id":"9","transfer_unit_rate":"secret","transfer_rate_source":"MANUAL","transfer_fee":"secret2"}}],"guards":[]}
            """
                                    .formatted(table));
            assertThat(state.changes().getFirst().before())
                    .containsEntry("transfer_fee", null)
                    .containsEntry("transfer_unit_rate", null)
                    .containsEntry("transfer_rate_source", null);
            assertThat(state.changes().getFirst().after())
                    .containsEntry("transfer_fee", "secret2")
                    .containsEntry("transfer_unit_rate", "secret")
                    .containsEntry("transfer_rate_source", "MANUAL");
            assertThat(codec.read(codec.write(state))).isEqualTo(state);
        }
    }

    @Test
    void readsNumericIdsFromExistingFormatOneHistory() {
        HistoryChangeSet state =
                codec.read(
                        """
                {"format":1,"changes":[{"table":"budgets","id":12,"before":null,
                "after":{"id":"12","amount":"100"}}],"guards":[{"table":"categories",
                "id":3,"before":[],"after":[{"table":"budgets","column":"category_id","id":12}]}]}
                """);
        assertThat(state.changes().getFirst().id()).isEqualTo("12");
        assertThat(state.guards().getFirst().after().getFirst().id()).isEqualTo("12");
        assertThat(codec.read(codec.write(state))).isEqualTo(state);
    }

    @Test
    void preservesUuidChildIdentifiersWithoutNumericCoercion() {
        String id = "53b1df2c-a12c-43cf-84b4-723a2d0b0147";
        HistoryChangeSet state =
                new HistoryChangeSet(
                        1,
                        List.of(
                                new HistoryChangeSet.Change(
                                        "budget_alerts",
                                        id,
                                        null,
                                        Map.of("id", id, "budget_id", "12"))),
                        List.of());
        assertThat(codec.read(codec.write(state))).isEqualTo(state);
    }
}
