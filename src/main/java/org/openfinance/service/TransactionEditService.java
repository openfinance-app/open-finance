package org.openfinance.service;

import java.util.List;
import java.util.Locale;
import org.openfinance.dto.TransactionEdit;
import org.openfinance.service.ai.EditTransactionTool;

public interface TransactionEditService {
    TransactionEdit.Preview preview(Long owner, EditTransactionTool request, Locale locale);

    TransactionEdit propose(
            Long owner,
            EditTransactionTool request,
            Locale locale,
            TransactionEdit.Preview accepted);

    List<TransactionEdit> pending(Long owner);

    void approve(Long owner, List<Long> editIds);

    void discard(Long owner, List<Long> editIds);
}
