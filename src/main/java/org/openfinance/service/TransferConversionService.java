package org.openfinance.service;

import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransferConversionRequest;

public interface TransferConversionService {
    TransactionResponse convertToTransfer(
            Long transactionId, Long userId, TransferConversionRequest request);
}
