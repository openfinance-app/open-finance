package org.openfinance.service;

import java.time.LocalDate;
import java.util.Optional;
import org.openfinance.dto.TradeQuote;

public interface InvestmentTradeService {
    Optional<TradeQuote> quote(
            String transferId, Long userId, LocalDate date, LocalDate receiptDate);

    /** Validate and complete a trade correction before any account or holding is changed. */
    TransferEdit prepare(TransferEdit edit);
}
