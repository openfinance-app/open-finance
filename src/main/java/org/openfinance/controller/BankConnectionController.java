package org.openfinance.controller;

import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Directory;
import org.openfinance.dto.BankApi.Discovery;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Lookup;
import org.openfinance.dto.BankApi.Mapping;
import org.openfinance.dto.BankApi.Overview;
import org.openfinance.dto.BankApi.PostedReview;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Result;
import org.openfinance.dto.BankApi.Schedule;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.User;
import org.openfinance.service.PostedBankReview;
import org.openfinance.service.bank.BankDiscoveryService;
import org.openfinance.service.bank.BankSyncService;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/bank-connections")
@RequiredArgsConstructor
public class BankConnectionController {
    private final BankSyncService service;
    private final PostedBankReview postedReview;
    private final BankDiscoveryService discovery;

    @PostMapping("/discovery/{directory}")
    public Discovery discover(
            @AuthenticationPrincipal User user,
            @PathVariable Directory directory,
            @Valid @RequestBody Lookup lookup) {
        return discovery.find(user.getId(), directory, lookup);
    }

    @PostMapping("/posted-review")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void reviewPosted(
            @AuthenticationPrincipal User user, @Valid @RequestBody PostedReview review) {
        postedReview.save(user.getId(), review);
    }

    @GetMapping
    public Overview overview(@AuthenticationPrincipal User user) {
        return service.list(user.getId());
    }

    @PostMapping("/institutions")
    public List<Institution> institutions(@Valid @RequestBody Setup setup) {
        return service.institutions(setup);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Result connect(@AuthenticationPrincipal User user, @Valid @RequestBody Setup setup) {
        return service.connect(user.getId(), null, setup);
    }

    @PostMapping("/{id}/reconnect")
    public Result reconnect(
            @AuthenticationPrincipal User user,
            @PathVariable Long id,
            @Valid @RequestBody Setup setup) {
        return service.connect(user.getId(), id, setup);
    }

    @PostMapping("/{id}/continue")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void advance(
            @AuthenticationPrincipal User user,
            @PathVariable Long id,
            @Valid @RequestBody Reply reply) {
        service.advance(user.getId(), id, reply);
    }

    @PostMapping("/{id}/accounts")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void select(
            @AuthenticationPrincipal User user,
            @PathVariable Long id,
            @Valid @RequestBody Mapping mapping) {
        service.select(user.getId(), id, mapping);
    }

    @DeleteMapping("/{id}/accounts/{key}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unlink(
            @AuthenticationPrincipal User user, @PathVariable Long id, @PathVariable String key) {
        service.unlink(user.getId(), id, key);
    }

    @PostMapping("/{id}/accounts/{key}/opening-review")
    @ResponseStatus(HttpStatus.CREATED)
    public Long reviewOpening(
            @AuthenticationPrincipal User user, @PathVariable Long id, @PathVariable String key) {
        return service.reviewOpening(user.getId(), id, key);
    }

    @PatchMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void schedule(
            @AuthenticationPrincipal User user,
            @PathVariable Long id,
            @Valid @RequestBody Schedule schedule) {
        service.schedule(user.getId(), id, schedule);
    }

    @PostMapping("/{id}/sync")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void sync(@AuthenticationPrincipal User user, @PathVariable Long id) {
        service.sync(user.getId(), id, false);
    }

    @PostMapping("/{id}/accounts/{key}/sync")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void syncAccount(
            @AuthenticationPrincipal User user, @PathVariable Long id, @PathVariable String key) {
        service.syncAccount(user.getId(), id, key);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void disconnect(@AuthenticationPrincipal User user, @PathVariable Long id) {
        service.disconnect(user.getId(), id);
    }
}
