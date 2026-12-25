package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.PropertyValuationHistoryResponse;
import org.openfinance.dto.PropertyValuationHistoryResponse.Estimate;
import org.openfinance.dto.PropertyValuationRequest;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RealEstateValueHistory;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.RealEstatePropertyNotFoundException;
import org.openfinance.provider.InseeHousingIndices;
import org.openfinance.repository.LiabilityTrancheRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.RealEstateValueHistoryRepository;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.util.FrenchPropertyMarket;
import org.openfinance.util.HousingPriceIndex;
import org.openfinance.util.PropertyValuationHistory;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@RequiredArgsConstructor
public class PropertyValuationServiceImpl implements PropertyValuationService {
    private final RealEstateRepository properties;
    private final RealEstateValueHistoryRepository valuations;
    private final LiabilityTrancheRepository tranches;
    private final NetWorthRepository snapshots;
    private final RealEstateService realEstate;
    private final OperationHistoryService operations;
    private final ExchangeRateService rates;
    private final InseeHousingIndices indices;

    @Override
    @Transactional(readOnly = true)
    public PropertyValuationHistoryResponse history(Long propertyId, Long userId) {
        return timeline(property(propertyId, userId, false)).history(rates);
    }

    @Override
    @Transactional(readOnly = true)
    public Estimate preview(Long propertyId, Long userId, LocalDate start, LocalDate editing) {
        RealEstateProperty property = property(propertyId, userId, true);
        requireDate(property, start);
        PropertyTimeline history = timeline(property);
        RealEstateValueHistory proposed = automatic(property, history, start, editing);
        return proposed == null ? null : history.preview(proposed, editing).estimate();
    }

    @Override
    @CacheEvict(
            value = {
                "dashboardSummary",
                "netWorthSummary",
                "accountSummaries",
                "networthAllocation",
                "assetAllocation",
                "portfolioPerformance"
            },
            allEntries = true)
    @ReversibleOperation(
            entity = EntityType.REAL_ESTATE,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public RealEstatePropertyResponse change(
            Long propertyId,
            Long userId,
            LocalDate originalDate,
            Long revision,
            PropertyValuationRequest request) {
        RealEstateProperty property = property(propertyId, userId, true);
        RealEstatePropertyResponse before = realEstate.toResponseWithDecryption(property);
        PropertyTimeline history = timeline(property);
        RealEstateValueHistory original = history.on(originalDate);
        if (originalDate != null) {
            if (original == null
                    || revision != null
                            && !revision.equals(Objects.requireNonNullElse(original.getId(), 0L)))
                throw invalid("missing", "The valuation has changed");
            if (request != null
                    && !originalDate.equals(request.effectiveDate())
                    && history.on(request.effectiveDate()) != null)
                throw invalid("duplicate", "Another valuation already uses this date");
        }
        RealEstateValueHistory next =
                request == null ? null : replacement(property, history, original, request);
        LocalDate replaced = originalDate == null ? request.effectiveDate() : originalDate;
        // The last appraisal on each day wins in historical data. Removing that day must not
        // revive superseded totals, or remove unrelated signed adjustments for the same date.
        for (RealEstateValueHistory row : history.appraisals()) {
            if (row.getEffectiveDate().equals(replaced)) {
                if (row.getId() != null) valuations.delete(row);
            } else if (row.getId() == null) valuations.save(row);
        }
        if (next != null) valuations.save(next);
        LocalDate first =
                next != null && next.getEffectiveDate().isBefore(replaced)
                        ? next.getEffectiveDate()
                        : replaced;
        synchronize(property, first);
        operations.record(
                userId,
                EntityType.REAL_ESTATE,
                propertyId,
                property.getName(),
                OperationType.UPDATE,
                before,
                null);
        return realEstate.toResponseWithDecryption(property);
    }

    private RealEstateValueHistory replacement(
            RealEstateProperty property,
            PropertyTimeline history,
            RealEstateValueHistory original,
            PropertyValuationRequest request) {
        LocalDate day = request.effectiveDate();
        requireDate(property, day);
        if (request.valuationMode() == AssetValuationMode.AUTOMATIC) {
            LocalDate editing = original == null ? null : original.getEffectiveDate();
            RealEstateValueHistory row = automatic(property, history, day, editing);
            if (row == null)
                throw invalid("propertyIndex", "No index is available for this property");
            Estimate preview = history.preview(row, editing).estimate();
            if (preview == null)
                throw invalid("propertyIndex", "A covered reference value is required");
            row.setRecordedValue(preview.referenceValue().toPlainString());
            return row;
        }
        RealEstateValueHistory row = entry(property, day, request.value());
        if (original != null && original.getMarketIndex() == null) {
            row.setCreatedAt(original.getCreatedAt());
            row.setCurrency(original.getCurrency());
            row.setCurrencyId(original.getCurrencyId());
        }
        return row;
    }

    private RealEstateValueHistory automatic(
            RealEstateProperty property,
            PropertyTimeline history,
            LocalDate start,
            LocalDate editing) {
        String code = FrenchPropertyMarket.series(property);
        RealEstateValueHistory original = history.on(editing);
        if (original != null && original.index() != null) code = original.index().code();
        HousingPriceIndex market = indices.find(code);
        // A restored backup can have more recent data than the bundled snapshot.
        for (RealEstateValueHistory prior : history.appraisals()) {
            if (prior.index() != null
                    && prior.index().code().equals(code)
                    && (market == null || prior.index().supersedes(market))) market = prior.index();
        }
        if (market == null) return null;
        RealEstateValueHistory row = entry(property, start, BigDecimal.ZERO);
        row.setMarketIndex(market.encode());
        return row;
    }

    private RealEstateValueHistory entry(
            RealEstateProperty property, LocalDate day, BigDecimal value) {
        return RealEstateValueHistory.builder()
                .userId(property.getUserId())
                .propertyId(property.getId())
                .effectiveDate(day)
                .createdAt(LocalDateTime.now())
                .recordedValue(value.toPlainString())
                .currencyId(property.getCurrencyId())
                .currency(property.getCurrency())
                .build();
    }

    private void requireDate(RealEstateProperty property, LocalDate day) {
        if (day.isBefore(property.getPurchaseDate()) || day.isAfter(ReportingClock.today()))
            throw invalid("date", "Choose a date between acquisition and today");
    }

    private RealEstateProperty property(Long id, Long user, boolean writing) {
        RealEstateProperty property =
                properties
                        .findByIdAndUserId(id, user)
                        .orElseThrow(
                                () -> RealEstatePropertyNotFoundException.byIdAndUser(id, user));
        if (property.getAcquisitionType() == AcquisitionType.PLANNED
                || writing && property.getSoldDate() != null)
            throw invalid("propertyOwned", "Valuations require an owned property");
        return property;
    }

    private PropertyTimeline timeline(RealEstateProperty property) {
        return new PropertyTimeline(
                property,
                valuations.findByPropertyIdAndUserIdOrderByEffectiveDateAsc(
                        property.getId(), property.getUserId()),
                tranches.findByRealEstateIdAndUserId(property.getId(), property.getUserId()));
    }

    private void synchronize(RealEstateProperty property, LocalDate from) {
        realEstate.synchronizeValuation(property, property.getUserId());
        snapshots.deleteByUserIdAndSnapshotDateBetween(
                property.getUserId(), from, ReportingClock.today());
    }

    @Override
    @Transactional(readOnly = true)
    public boolean hasIndexedProperties(Long userId) {
        return !valuations.findIndexedProperties(userId, ReportingClock.today()).isEmpty();
    }

    @Override
    @CacheEvict(
            value = {
                "dashboardSummary",
                "netWorthSummary",
                "accountSummaries",
                "networthAllocation",
                "assetAllocation",
                "portfolioPerformance"
            },
            allEntries = true,
            condition = "#result > 0")
    public int refresh(Long userId) {
        LocalDate today = ReportingClock.today();
        int updated = 0;
        for (Long id : valuations.findIndexedProperties(userId, today)) {
            RealEstateProperty property = property(id, userId, true);
            List<RealEstateValueHistory> history = valuations.findHistoryUpToDate(id, today);
            RealEstateValueHistory active = PropertyValuationHistory.latest(history, today);
            if (active == null || active.index() == null) continue;
            HousingPriceIndex index = indices.find(active.index().code());
            if (index == null || !index.supersedes(active.index())) continue;
            active.setMarketIndex(index.encode());
            valuations.save(active);
            synchronize(property, active.getEffectiveDate());
            updated++;
        }
        return updated;
    }

    private InvalidTransactionException invalid(String key, String message) {
        return InvalidTransactionException.assetValuation(key, message);
    }
}
