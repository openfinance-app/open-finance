package org.openfinance.service;

import java.time.LocalDate;
import org.openfinance.dto.TransactionCorrection;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;

/** Applies a reviewed correction inside the same history entry as its payment or transfer. */
public interface TransactionCorrectionService {
    static boolean linkedPayment(Transaction payment) {
        return payment.getType() == TransactionType.EXPENSE
                && payment.getTransferId() == null
                && payment.getMovementType() == null
                && payment.getInvestmentQuantity() == null
                && payment.getLiabilityId() == null
                && (payment.getRealEstateId() != null || payment.getAssetId() != null);
    }

    TransactionCorrection review(Long transactionId, Long userId);

    void correctDraw(TransferEdit edit);

    LocalDate correctPayment(Transaction payment, TransactionRequest request);
}
