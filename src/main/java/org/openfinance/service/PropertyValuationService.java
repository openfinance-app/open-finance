package org.openfinance.service;

import java.time.LocalDate;
import org.openfinance.dto.PropertyValuationHistoryResponse;
import org.openfinance.dto.PropertyValuationRequest;
import org.openfinance.dto.RealEstatePropertyResponse;

public interface PropertyValuationService {
    PropertyValuationHistoryResponse history(Long propertyId, Long userId);

    PropertyValuationHistoryResponse.Estimate preview(
            Long propertyId, Long userId, LocalDate start, LocalDate editing);

    RealEstatePropertyResponse change(
            Long propertyId,
            Long userId,
            LocalDate originalDate,
            Long revision,
            PropertyValuationRequest request);

    boolean hasIndexedProperties(Long userId);

    int refresh(Long userId);
}
