package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.AssetRequest;
import org.openfinance.dto.AssetResponse;
import org.openfinance.dto.AssetValuationHistory;
import org.openfinance.dto.AssetValuationRequest;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.entity.PhysicalAssetValuation;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.PhysicalAssetValuationRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.util.PhysicalAssetTimeline;
import org.openfinance.util.PhysicalDepreciation;
import org.openfinance.util.ReportingClock;
import org.openfinance.util.ValuationContributions;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@RequiredArgsConstructor
public class AssetValuationServiceImpl implements AssetValuationService {
    private final PhysicalAssetValuationRepository valuations;
    private final TransactionRepository transactions;
    private final NetWorthRepository snapshots;

    @Override
    public void initialize(Asset asset, AssetRequest request) {
        if (request.getValuationMode() == AssetValuationMode.AUTOMATIC) {
            requireAutomatic(asset);
            // The persisted unit price is only used in manual mode.
            asset.setCurrentPrice(BigDecimal.ZERO);
            asset.setAutomaticIncrease(BigDecimal.ZERO);
            asset.setValuationMode(AssetValuationMode.AUTOMATIC);
            asset.setDepreciationBasis(asset.acquisitionBasis());
        }
        if (!asset.isPhysical() || asset.getAcquisitionType() == AcquisitionType.PLANNED) return;
        if (!request.hasValuation()) {
            startFromAcquisition(asset);
            return;
        }
        asset.setValuationRecordedAt(asset.getLastUpdated());
        asset.setValuationEffectiveDate(
                asset.usesAutomaticValuation() ? asset.getPurchaseDate() : ReportingClock.today());
    }

    @Override
    public void recordInitial(Asset asset) {
        if (asset.getValuationEffectiveDate() == null) return;
        valuations.save(
                entry(
                        asset,
                        asset.getValuationMode(),
                        asset.getValuationEffectiveDate(),
                        asset.usesAutomaticValuation()
                                ? asset.acquisitionBasis()
                                : asset.getTotalValue(),
                        asset.getValuationRecordedAt()));
    }

    @Override
    public void preserveExisting(Asset asset) {
        if (!asset.isPhysical()
                || asset.getValuationEffectiveDate() != null
                || asset.getAcquisitionType() == AcquisitionType.PLANNED
                || asset.getSoldDate() != null) return;
        // A migration cannot multiply encrypted quantities or separate existing improvements.
        PhysicalAssetValuation prior = timeline(asset).latest();
        if (prior.getId() == null) valuations.save(prior);
        // A date inferred from legacy data is not confirmation from the owner. Only an
        // explicit current valuation can unlock reversals on a previously unconfirmed item.
        asset.setValuationEffectiveDate(prior.getEffectiveDate());
    }

    @Override
    public void update(Asset asset, AssetRequest request, AssetResponse previous) {
        AssetValuationMode mode =
                request.getValuationMode() == null
                        ? asset.getValuationMode()
                        : request.getValuationMode();
        if (!asset.isPhysical() || asset.getAcquisitionType() == AcquisitionType.PLANNED) {
            if (request.getValuationMode() == AssetValuationMode.AUTOMATIC)
                throw invalid("owned", "Valuations require an owned physical asset");
            clearPhysicalValuation(asset);
            return;
        }
        if (asset.getValuationEffectiveDate() == null && !request.hasValuation()) {
            // Completing a plan or changing an investment into a physical item.
            startFromAcquisition(asset);
            return;
        }
        if (acquisitionChanged(asset, previous)) {
            asset.setDepreciationBasis(null);
            if (followsAcquisition(asset, request, previous, mode)) {
                activateLatest(asset, timeline(asset));
                return;
            }
        }
        if (mode == AssetValuationMode.MANUAL
                && !request.hasValuation()
                && asset.getQuantity().compareTo(previous.getQuantity()) != 0) {
            // A dated appraisal is a total across all units. Correcting quantity redistributes
            // that total without inventing a new appraisal at the former unit price.
            requireOwned(asset);
            asset.updateTotalValue(previous.getTotalValue());
            return;
        }
        if (mode == AssetValuationMode.AUTOMATIC) {
            requireAutomatic(asset);
            // A client may include a unit price even on a metadata-only automatic edit.
            asset.setCurrentPrice(BigDecimal.ZERO);
        }
        if (!changed(asset, previous, request, mode)) return;
        requireOwned(asset);
        boolean initial = asset.getValuationEffectiveDate() == null;
        LocalDate date =
                initial
                                && mode == AssetValuationMode.AUTOMATIC
                                && !valuations.existsByUserIdAndAssetId(
                                        asset.getUserId(), asset.getId())
                        ? asset.getPurchaseDate()
                        : ReportingClock.today();
        recordChange(asset, previous, request, mode, date);
    }

    private void clearPhysicalValuation(Asset asset) {
        // A reclassified item no longer uses the physical estimate. Keep its dated rows for
        // undo or a later return to physical ownership.
        asset.setValuationMode(AssetValuationMode.MANUAL);
        asset.setValuationEffectiveDate(null);
        asset.setDepreciationBasis(null);
        asset.setValuationRecordedAt(null);
        asset.setAutomaticIncrease(null);
        asset.setValuationRemainder(BigDecimal.ZERO);
    }

    private void recordChange(
            Asset asset,
            AssetResponse previous,
            AssetRequest request,
            AssetValuationMode mode,
            LocalDate date) {
        BigDecimal basis = asset.acquisitionBasis();
        if (mode == AssetValuationMode.AUTOMATIC
                && asset.usesAutomaticValuation()
                && !acquisitionChanged(asset, previous)) {
            PhysicalAssetValuation prior = timeline(asset).latest();
            if (prior != null) basis = prior.getRecordedValue();
        }
        if (mode == AssetValuationMode.MANUAL) {
            asset.setDepreciationRate(null);
            asset.setResidualPercent(null);
        } else if (!asset.usesAutomaticValuation()) {
            asset.setDepreciationRate(request.getDepreciationRate());
            asset.setResidualPercent(request.getResidualPercent());
        }
        asset.setValuationMode(mode);
        asset.setValuationRemainder(BigDecimal.ZERO);
        BigDecimal value = asset.usesAutomaticValuation() ? basis : asset.getTotalValue();
        PhysicalAssetValuation change = entry(asset, mode, date, value, LocalDateTime.now());
        setBoundary(asset, change);
        valuations.save(change);
        if (asset.usesAutomaticValuation()) {
            refreshAutomatic(asset, timeline(asset));
        } else {
            asset.setDepreciationBasis(null);
            asset.setAutomaticIncrease(null);
        }
        clearSnapshots(asset, date, null);
    }

    private boolean changed(
            Asset asset, AssetResponse previous, AssetRequest request, AssetValuationMode mode) {
        if (asset.getValuationEffectiveDate() == null
                || mode != previous.getValuationMode()
                || asset.getQuantity().compareTo(previous.getQuantity()) != 0) return true;
        if (mode == AssetValuationMode.MANUAL) {
            return request.getCurrentPrice() != null
                    && (asset.getValuationRecordedAt() == null
                            || request.getCurrentPrice().compareTo(previous.getCurrentPrice())
                                    != 0);
        }
        PhysicalDepreciation model = asset.depreciation();
        return !sameNumber(model.annualRate(), previous.getDepreciationRate())
                || !sameNumber(model.residualPercent(), previous.getResidualPercent())
                || asset.getCondition() != previous.getCondition()
                || asset.getType() != previous.getType()
                || acquisitionChanged(asset, previous);
    }

    /**
     * Until an appraisal exists, follow purchase corrections unless the owner also supplied an
     * independent estimate.
     */
    private boolean followsAcquisition(
            Asset asset, AssetRequest request, AssetResponse previous, AssetValuationMode mode) {
        return mode == AssetValuationMode.MANUAL
                && previous.getValuationMode() == mode
                && asset.getValuationEffectiveDate() != null
                && asset.getSoldDate() == null
                && (request.getCurrentPrice() == null
                        || request.getCurrentPrice().compareTo(previous.getCurrentPrice()) == 0)
                && !valuations.existsByUserIdAndAssetId(asset.getUserId(), asset.getId());
    }

    private boolean sameNumber(BigDecimal current, BigDecimal prior) {
        return current == null ? prior == null : prior != null && current.compareTo(prior) == 0;
    }

    private boolean acquisitionChanged(Asset asset, AssetResponse previous) {
        return asset.getQuantity().compareTo(previous.getQuantity()) != 0
                || asset.getPurchasePrice().compareTo(previous.getPurchasePrice()) != 0
                || !Objects.equals(asset.getPurchaseDate(), previous.getPurchaseDate())
                || asset.getAcquisitionType() != previous.getAcquisitionType()
                || !asset.sameReceivedValue(previous.getReceivedValue());
    }

    @Override
    @Transactional(readOnly = true)
    public AssetValuationHistory history(Asset asset) {
        if (!asset.isPhysical() || asset.getAcquisitionType() == AcquisitionType.PLANNED)
            throw invalid("owned", "Valuations require an owned physical asset");
        return timeline(asset).history();
    }

    /** Improvements incorporated into an appraisal must not be added again or reversed twice. */
    @Override
    @Transactional(readOnly = true)
    public boolean alreadyIncluded(Asset asset, LocalDate movementDate, LocalDateTime recordedAt) {
        if (!asset.depreciation().followsAppraisals()) return false;
        PhysicalAssetTimeline history =
                new PhysicalAssetTimeline(
                        asset,
                        valuations.findByUserIdAndAssetIdOrderByEffectiveDateAscIdAsc(
                                asset.getUserId(), asset.getId()),
                        List.of());
        PhysicalAssetValuation latest = history.latest();
        PhysicalAssetValuation observed = latest == null ? null : history.reference(latest);
        return observed != null
                && !ValuationContributions.applies(
                        movementDate,
                        recordedAt,
                        observed.getEffectiveDate(),
                        observed.getCreatedAt());
    }

    /** A day is the editable unit. Removing it also removes any superseded revisions. */
    @Override
    public void change(
            Asset asset, LocalDate originalDate, Long revision, AssetValuationRequest request) {
        requireOwned(asset);
        if (originalDate == null) preserveExisting(asset);
        PhysicalAssetTimeline before = timeline(asset);
        PhysicalAssetValuation original = originalDate == null ? null : before.on(originalDate);
        if (originalDate != null) {
            if (original == null
                    || (revision != null
                            && !revision.equals(original.getId() == null ? 0L : original.getId())))
                throw invalid("missing", "This valuation has changed or no longer exists");
            if (request != null
                    && !originalDate.equals(request.effectiveDate())
                    && before.on(request.effectiveDate()) != null)
                throw invalid("duplicate", "Another valuation already uses this date");
        }
        PhysicalAssetValuation replacement =
                request == null ? null : editedEntry(asset, request, original);
        if (original != null) {
            valuations.deleteByUserIdAndAssetIdAndEffectiveDate(
                    asset.getUserId(), asset.getId(), originalDate);
            // A deleted legacy total must not be inferred again when the last row is gone.
            if (asset.getValuationEffectiveDate() == null)
                asset.setValuationEffectiveDate(asset.getPurchaseDate());
        }
        if (replacement != null) valuations.save(replacement);
        PhysicalAssetTimeline after = timeline(asset);
        // POST can also supersede a manual valuation on the same day. Its effect on later
        // automatic periods ends only when another manual valuation takes over.
        PhysicalAssetValuation displaced =
                original != null ? original : before.on(replacement.getEffectiveDate());
        if (displaced != null)
            clearSnapshots(asset, displaced.getEffectiveDate(), before.nextIndependent(displaced));
        if (replacement != null
                && (displaced == null
                        || !replacement.getEffectiveDate().equals(displaced.getEffectiveDate())
                        || replacement.getValuationMode() != displaced.getValuationMode()))
            clearSnapshots(
                    asset, replacement.getEffectiveDate(), after.nextIndependent(replacement));
        if (original == before.latest()
                || replacement != null && after.nextChange(replacement.getEffectiveDate()) == null)
            activateLatest(asset, after);
        else if (asset.usesAutomaticValuation() && asset.depreciation().followsAppraisals())
            refreshAutomatic(asset, after);
    }

    private PhysicalAssetValuation editedEntry(
            Asset asset, AssetValuationRequest request, PhysicalAssetValuation prior) {
        LocalDate date = request.effectiveDate();
        if (date.isBefore(asset.getPurchaseDate()) || date.isAfter(ReportingClock.today()))
            throw invalid("date", "Choose a date between acquisition and today");
        boolean keepPeriod = prior != null && request.valuationMode() == prior.getValuationMode();
        // Correcting a recorded total does not silently absorb improvements entered afterwards.
        LocalDateTime recorded = keepPeriod ? prior.getCreatedAt() : LocalDateTime.now();
        if (request.valuationMode() == AssetValuationMode.MANUAL)
            return entry(asset, request.valuationMode(), date, request.value(), recorded);
        if (!keepPeriod) requireAutomatic(asset);
        PhysicalDepreciation settings =
                keepPeriod && prior.getUsefulLifeYears() != null
                        ? PhysicalDepreciation.legacy(asset.getType(), null, null)
                        : PhysicalDepreciation.forType(
                                asset.getType(),
                                keepPeriod ? prior.getDepreciationRate() : null,
                                keepPeriod ? prior.getResidualPercent() : null);
        boolean custom = request.depreciationRate() != null;
        return PhysicalAssetValuation.builder()
                .assetId(asset.getId())
                .userId(asset.getUserId())
                .effectiveDate(date)
                .createdAt(recorded)
                .valuationMode(AssetValuationMode.AUTOMATIC)
                .recordedValue(keepPeriod ? prior.getRecordedValue() : asset.acquisitionBasis())
                .depreciationRate(custom ? request.depreciationRate() : settings.annualRate())
                .residualPercent(custom ? request.residualPercent() : settings.residualPercent())
                .condition(
                        custom
                                ? request.condition()
                                : keepPeriod ? prior.getCondition() : asset.getCondition())
                .build();
    }

    private void startFromAcquisition(Asset asset) {
        requireOwned(asset);
        // Mark this as a known acquisition before building the timeline. A missing boundary
        // otherwise represents an older asset whose existing price must be preserved.
        asset.setValuationEffectiveDate(asset.getPurchaseDate());
        PhysicalAssetTimeline history =
                asset.getId() == null
                        ? new PhysicalAssetTimeline(asset, List.of(), List.of())
                        : timeline(asset);
        activateLatest(asset, history);
    }

    /** Restore the current projection only when the active period changes. */
    private void activateLatest(Asset asset, PhysicalAssetTimeline history) {
        PhysicalAssetValuation latest = history.latest();
        asset.setValuationEffectiveDate(
                latest == null ? asset.getPurchaseDate() : latest.getEffectiveDate());
        asset.setValuationRecordedAt(
                latest == null ? asset.getPurchaseDate().atStartOfDay() : latest.getCreatedAt());
        asset.setLastUpdated(LocalDateTime.now());
        asset.setValuationMode(
                latest == null ? AssetValuationMode.MANUAL : latest.getValuationMode());
        if (asset.usesAutomaticValuation()) {
            asset.setCondition(latest.getCondition());
            refreshAutomatic(asset, history);
            asset.setCurrentPrice(BigDecimal.ZERO);
            asset.setValuationRemainder(BigDecimal.ZERO);
        } else {
            asset.setDepreciationRate(null);
            asset.setResidualPercent(null);
            asset.setDepreciationBasis(null);
            asset.setAutomaticIncrease(null);
            asset.updateTotalValue(history.valueAt(ReportingClock.today()));
        }
    }

    private void refreshAutomatic(Asset asset, PhysicalAssetTimeline history) {
        PhysicalAssetValuation change = history.latest();
        PhysicalDepreciation model = history.depreciation(change);
        asset.setDepreciationRate(model.annualRate());
        asset.setResidualPercent(model.residualPercent());
        asset.setDepreciationBasis(history.startingAmount(change));
        asset.setAutomaticIncrease(
                history.increases(ReportingClock.today(), history.reference(change)));
    }

    private PhysicalAssetTimeline timeline(Asset asset) {
        return new PhysicalAssetTimeline(
                asset,
                valuations.findByUserIdAndAssetIdOrderByEffectiveDateAscIdAsc(
                        asset.getUserId(), asset.getId()),
                movements(asset));
    }

    private List<Transaction> movements(Asset asset) {
        return transactions.findByAssetIdAndUserId(asset.getId(), asset.getUserId());
    }

    private void clearSnapshots(Asset asset, LocalDate from, LocalDate next) {
        snapshots.deleteByUserIdAndSnapshotDateBetween(
                asset.getUserId(), from, next == null ? ReportingClock.today() : next.minusDays(1));
    }

    private void setBoundary(Asset asset, PhysicalAssetValuation change) {
        asset.setValuationEffectiveDate(change.getEffectiveDate());
        asset.setValuationRecordedAt(change.getCreatedAt());
        asset.setLastUpdated(change.getCreatedAt());
    }

    private PhysicalAssetValuation entry(
            Asset asset,
            AssetValuationMode mode,
            LocalDate date,
            BigDecimal total,
            LocalDateTime recordedAt) {
        boolean automatic = mode == AssetValuationMode.AUTOMATIC;
        return PhysicalAssetValuation.builder()
                .assetId(asset.getId())
                .userId(asset.getUserId())
                .valuationMode(mode)
                .effectiveDate(date)
                .createdAt(recordedAt)
                .recordedValue(total)
                .depreciationRate(automatic ? asset.getDepreciationRate() : null)
                .residualPercent(automatic ? asset.getResidualPercent() : null)
                .condition(automatic ? asset.getCondition() : null)
                .build();
    }

    private void requireOwned(Asset asset) {
        if (!asset.isPhysical()
                || asset.getAcquisitionType() == AcquisitionType.PLANNED
                || asset.getSoldDate() != null)
            throw invalid("owned", "Valuations require an owned physical asset");
    }

    private void requireAutomatic(Asset asset) {
        requireOwned(asset);
        BigDecimal basis = asset.acquisitionBasis();
        if (basis == null || basis.signum() <= 0)
            throw invalid("basis", "Automatic depreciation requires a positive acquisition value");
    }

    private InvalidTransactionException invalid(String key, String message) {
        return InvalidTransactionException.assetValuation(key, message);
    }
}
