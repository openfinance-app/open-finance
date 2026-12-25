package org.openfinance.repository;

import java.time.LocalDate;
import java.util.List;
import org.openfinance.entity.PhysicalAssetValuation;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PhysicalAssetValuationRepository
        extends JpaRepository<PhysicalAssetValuation, Long> {
    boolean existsByUserIdAndAssetId(Long userId, Long assetId);

    void deleteByUserIdAndAssetIdAndEffectiveDate(
            Long userId, Long assetId, LocalDate effectiveDate);

    List<PhysicalAssetValuation> findByUserIdAndAssetIdOrderByEffectiveDateAscIdAsc(
            Long userId, Long assetId);

    List<PhysicalAssetValuation> findByUserIdOrderByEffectiveDateAscIdAsc(Long userId);
}
