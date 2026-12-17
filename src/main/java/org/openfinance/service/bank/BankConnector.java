package org.openfinance.service.bank;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;

interface BankConnector {
    record Entry(
            String id,
            LocalDate booked,
            BigDecimal amount,
            String currency,
            String payee,
            String description,
            String memo) {}

    record Snapshot(Map<String, List<Entry>> entries, boolean partial) {
        Snapshot(Map<String, List<Entry>> entries) {
            this(entries, false);
        }
    }

    Provider provider();

    default List<Institution> institutions(Setup request) {
        throw new BankSyncException(Code.INVALID_SETUP);
    }

    /** Returns the consent URL for redirect-based providers only. */
    String begin(BankState state, Setup request);

    /** Returns false only when a background poll left the same job waiting unchanged. */
    default boolean complete(BankState state, Reply reply) {
        throw new BankSyncException(Code.INVALID_SETUP);
    }

    /** Asynchronous refresh can ask for more input before the read. */
    default void refresh(BankState state, List<String> keys) {}

    /** Fetch the current account list and booked entries for selected accounts. */
    Snapshot read(BankState state, Map<String, LocalDate> starts, LocalDate today);

    default void disconnect(BankState state) {}
}
