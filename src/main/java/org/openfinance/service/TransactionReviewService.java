package org.openfinance.service;

import org.openfinance.dto.TransactionReview.Confirmation;
import org.openfinance.dto.TransactionReview.Entry;
import org.openfinance.dto.TransactionReview.Reason;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

public interface TransactionReviewService {
    Page<Entry> preview(Long owner, Reason reason, Pageable page);

    void confirm(Long owner, Reason reason, Confirmation confirmation);
}
