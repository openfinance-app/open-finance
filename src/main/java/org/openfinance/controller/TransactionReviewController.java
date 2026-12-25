package org.openfinance.controller;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TransactionReview.Confirmation;
import org.openfinance.dto.TransactionReview.Entry;
import org.openfinance.dto.TransactionReview.Reason;
import org.openfinance.entity.User;
import org.openfinance.service.TransactionReviewService;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/transactions/review/{reason}")
@RequiredArgsConstructor
public class TransactionReviewController {
    private final TransactionReviewService reviews;

    @PostMapping("/preview")
    public Page<Entry> preview(
            @AuthenticationPrincipal User user,
            @PathVariable String reason,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "100") @Min(1) @Max(100) int size) {
        return reviews.preview(user.getId(), Reason.fromPath(reason), PageRequest.of(page, size));
    }

    @PostMapping("/confirm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void confirm(
            @AuthenticationPrincipal User user,
            @PathVariable String reason,
            @Valid @RequestBody Confirmation confirmation) {
        reviews.confirm(user.getId(), Reason.fromPath(reason), confirmation);
    }
}
