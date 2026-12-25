package org.openfinance.service;

import java.time.LocalDate;
import java.time.LocalDateTime;
import org.openfinance.dto.AssetRequest;
import org.openfinance.dto.AssetResponse;
import org.openfinance.dto.AssetValuationHistory;
import org.openfinance.dto.AssetValuationRequest;
import org.openfinance.entity.Asset;

/** Coordinates physical valuations with asset creation, edits and independent dated entries. */
public interface AssetValuationService {
    void initialize(Asset asset, AssetRequest request);

    void recordInitial(Asset asset);

    void preserveExisting(Asset asset);

    void update(Asset asset, AssetRequest request, AssetResponse previous);

    AssetValuationHistory history(Asset asset);

    boolean alreadyIncluded(Asset asset, LocalDate movementDate, LocalDateTime recordedAt);

    void change(Asset asset, LocalDate originalDate, Long revision, AssetValuationRequest request);
}
