package org.openfinance.service;

import lombok.RequiredArgsConstructor;
import org.openfinance.dto.PurchaseUndo;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.exception.AssetNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.RealEstatePropertyNotFoundException;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.LiabilityAssetLinkRepository;
import org.openfinance.repository.LiabilityTrancheRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.TransactionRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Check the same ledger dependencies during review and again inside the deletion transaction. */
@Component
@RequiredArgsConstructor
public class OwnershipRemovalPolicy {
    private final TransactionRepository transactions;
    private final LiabilityTrancheRepository tranches;
    private final RealEstateRepository properties;
    private final AssetRepository assets;
    private final LiabilityAssetLinkRepository links;
    private final OperationHistoryService history;

    public record Review(
            boolean canDelete, Block blockedReason, boolean linkedDebt, PurchaseUndo purchase) {}

    @Transactional(readOnly = true)
    public Review reviewProperty(Long id, Long userId) {
        RealEstateProperty property =
                properties
                        .findByIdAndUserId(id, userId)
                        .orElseThrow(
                                () -> RealEstatePropertyNotFoundException.byIdAndUser(id, userId));
        Block block = propertyBlock(property);
        boolean debt = property.getMortgageId() != null || hasLinks(property.getAssetId(), userId);
        return review(userId, EntityType.REAL_ESTATE, id, block, debt);
    }

    @Transactional(readOnly = true)
    public Review reviewAsset(Long id, Long userId) {
        Asset asset =
                assets.findByIdAndUserId(id, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(id, userId));
        if (asset.getType() == AssetType.REAL_ESTATE) {
            throw new InvalidTransactionException("Manage real estate through its property record");
        }
        return review(userId, EntityType.ASSET, id, assetBlock(asset), hasLinks(id, userId));
    }

    private Review review(Long userId, EntityType type, Long id, Block block, boolean debt) {
        PurchaseUndo purchase =
                block == Block.PAYMENTS || block == Block.FINANCING
                        ? history.purchaseUndo(userId, type, id)
                        : null;
        return new Review(block == null, block, debt, purchase);
    }

    private boolean hasLinks(Long assetId, Long userId) {
        return assetId != null && !links.findByAssetIdAndUserId(assetId, userId).isEmpty();
    }

    public enum Block {
        IMPORTED(
                "This record belongs to an imported ledger. Archive it to preserve the original entries."),
        SOLD("This sale has recorded proceeds. Reverse the sale before deleting the record."),
        FINANCING(
                "A loan draw is linked to this record. Undo the purchase if eligible or resolve the financing first."),
        PAYMENTS(
                "This record has linked payments or trades. Undo the purchase if eligible or resolve the linked transactions first.");

        private final String message;

        Block(String message) {
            this.message = message;
        }

        public void reject() {
            throw InvalidTransactionException.removal(name(), message);
        }
    }

    public Block propertyBlock(RealEstateProperty property) {
        if (property.getSoldDate() != null) return Block.SOLD;
        if (property.getAsset() != null) {
            Block mirror = assetBlock(property.getAsset());
            if (mirror != null) return mirror;
        }
        Long id = property.getId();
        Long user = property.getUserId();
        if (tranches.existsByRealEstateIdAndUserId(id, user)) return Block.FINANCING;
        return transactions.existsByRealEstateIdAndUserIdAndIsDeletedFalse(id, user)
                ? Block.PAYMENTS
                : null;
    }

    public Block assetBlock(Asset asset) {
        if (asset.getImportSource() != null) return Block.IMPORTED;
        if (asset.getSoldDate() != null) return Block.SOLD;
        Long id = asset.getId();
        Long user = asset.getUserId();
        if (tranches.existsByAssetIdAndUserId(id, user)) return Block.FINANCING;
        return transactions.existsByAssetIdAndUserIdAndIsDeletedFalse(id, user)
                ? Block.PAYMENTS
                : null;
    }
}
