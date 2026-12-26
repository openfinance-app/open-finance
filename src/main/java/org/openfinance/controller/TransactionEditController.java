package org.openfinance.controller;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TransactionEdit;
import org.openfinance.entity.User;
import org.openfinance.service.TransactionEditService;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/transactions/ai-edits")
@RequiredArgsConstructor
public class TransactionEditController {
    private final TransactionEditService edits;

    @GetMapping
    public List<TransactionEdit> pending(@AuthenticationPrincipal User user) {
        return edits.pending(user.getId());
    }

    @PostMapping("/approve")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void approve(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody TransactionEdit.Selection selection) {
        edits.approve(user.getId(), selection.ids());
    }

    @PostMapping("/discard")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void discard(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody TransactionEdit.Selection selection) {
        edits.discard(user.getId(), selection.ids());
    }

    @PostMapping("/{id}/approve")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void approve(@AuthenticationPrincipal User user, @PathVariable @Positive Long id) {
        edits.approve(user.getId(), List.of(id));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void discard(@AuthenticationPrincipal User user, @PathVariable @Positive Long id) {
        edits.discard(user.getId(), List.of(id));
    }
}
