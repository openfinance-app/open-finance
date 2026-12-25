package org.openfinance.controller;

import jakarta.validation.Valid;
import java.time.LocalDate;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.PropertyValuationHistoryResponse;
import org.openfinance.dto.PropertyValuationRequest;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.provider.InseeHousingIndices;
import org.openfinance.service.PropertyValuationService;
import org.openfinance.util.ControllerUtil;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/real-estate")
@RequiredArgsConstructor
public class PropertyValuationController {
    private final PropertyValuationService valuations;
    private final InseeHousingIndices indices;

    @GetMapping("/{id}/valuations")
    public PropertyValuationHistoryResponse history(
            @PathVariable("id") Long id, Authentication auth) {
        return valuations.history(id, ControllerUtil.extractUserId(auth));
    }

    @GetMapping("/{id}/valuations/preview")
    public ResponseEntity<PropertyValuationHistoryResponse.Estimate> preview(
            @PathVariable("id") Long id,
            @RequestParam("date") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(value = "editing", required = false)
                    @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
                    LocalDate editing,
            Authentication auth) {
        PropertyValuationHistoryResponse.Estimate estimate =
                valuations.preview(id, ControllerUtil.extractUserId(auth), date, editing);
        return estimate == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(estimate);
    }

    @PostMapping("/{id}/valuations")
    public ResponseEntity<RealEstatePropertyResponse> add(
            @PathVariable("id") Long id,
            @Valid @RequestBody PropertyValuationRequest request,
            Authentication auth) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(
                        valuations.change(
                                id, ControllerUtil.extractUserId(auth), null, null, request));
    }

    @PutMapping("/{id}/valuations/{date}")
    public RealEstatePropertyResponse edit(
            @PathVariable("id") Long id,
            @PathVariable("date") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(value = "revision", required = false) Long revision,
            @Valid @RequestBody PropertyValuationRequest request,
            Authentication auth) {
        return valuations.change(id, ControllerUtil.extractUserId(auth), date, revision, request);
    }

    @DeleteMapping("/{id}/valuations/{date}")
    public RealEstatePropertyResponse delete(
            @PathVariable("id") Long id,
            @PathVariable("date") @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(value = "revision", required = false) Long revision,
            Authentication auth) {
        return valuations.change(id, ControllerUtil.extractUserId(auth), date, revision, null);
    }

    @PostMapping("/valuations/refresh")
    public int refresh(Authentication auth) {
        Long userId = ControllerUtil.extractUserId(auth);
        if (!valuations.hasIndexedProperties(userId)) return 0;
        // Never hold a SQLite transaction open during a network request.
        indices.refresh();
        return valuations.refresh(userId);
    }
}
