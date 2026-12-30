package org.openfinance.repository;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.openfinance.entity.AssetPriceHistory;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AssetPriceHistoryRepository extends JpaRepository<AssetPriceHistory, Long> {
    Optional<AssetPriceHistory> findByAssetIdAndUserIdAndPriceDate(
            Long assetId, Long userId, LocalDate priceDate);

    List<AssetPriceHistory> findByAssetIdAndUserIdOrderByPriceDateAsc(Long assetId, Long userId);
}
