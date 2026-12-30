package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.openfinance.dto.TradeExecution.Source;

/** The proposed rate is separate from the price implied by the saved ledger entries. */
public record TradeQuote(
        LocalDate date,
        LocalDate recordedDate,
        Source source,
        Source recordedSource,
        BigDecimal rate,
        BigDecimal fee,
        BigDecimal recordedRate,
        BigDecimal historicalRate,
        boolean discrepancy,
        int cashDecimals,
        BigDecimal maximumSent,
        BigDecimal minimumReceived) {}
