package org.openfinance.service;

import static java.math.BigDecimal.ZERO;
import static org.openfinance.dto.TransactionCorrection.reviewRequired;
import static org.openfinance.util.MoneyPrecision.CALCULATION_SCALE;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.TreeMap;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TransactionCorrection;
import org.openfinance.dto.TransactionCorrection.Action;
import org.openfinance.dto.TransactionCorrection.Kind;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Account;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityTranche;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.TrancheStatus;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.TransactionNotFoundException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.LiabilityTrancheRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.util.LoanMovementClassification;
import org.openfinance.util.LoanPostingPolicy;
import org.openfinance.util.MoneyPrecision;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional
public class TransactionCorrectionServiceImpl implements TransactionCorrectionService {
    private final AccountRepository accounts;
    private final TransactionRepository transactions;
    private final AssetRepository assets;
    private final RealEstateRepository properties;
    private final LiabilityRepository loans;
    private final LiabilityTrancheRepository tranches;
    private final LiabilityTrancheService allocations;
    private final RealEstateService propertyService;
    private final AssetService assetService;

    private record Review(
            TransactionCorrection values,
            Account account,
            Asset item,
            RealEstateProperty property,
            LiabilityTranche tranche,
            LoanCorrection debt) {}

    @Override
    @Transactional(readOnly = true)
    public TransactionCorrection review(Long transactionId, Long userId) {
        Transaction payment =
                transactions
                        .findByIdAndUserId(transactionId, userId)
                        .filter(row -> !Boolean.TRUE.equals(row.getIsDeleted()))
                        .orElseThrow(
                                () ->
                                        TransactionNotFoundException.byIdAndUser(
                                                transactionId, userId));
        return (payment.getTransferId() == null ? purchase(payment) : funding(payment)).values();
    }

    private Review unavailable(Transaction payment, Kind kind) {
        TransactionCorrection values =
                new TransactionCorrection(
                        kind,
                        payment.getAmount(),
                        payment.getCurrency(),
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null);
        return new Review(values, null, null, null, null, null);
    }

    private LoanCorrection limits(Liability loan, LiabilityTranche tranche) {
        return LoanCorrection.limits(
                loan,
                tranche,
                tranche == null ? ZERO : allocations.allocatedPrincipal(tranche),
                transactions.findByLiabilityIdAndUserId(loan.getId(), loan.getUserId()),
                tranches.findByLiabilityIdAndUserId(loan.getId(), loan.getUserId()));
    }

    private boolean eligible(Liability loan, Transaction payment) {
        return loan != null
                && loan.getArchivedOn() == null
                && loan.getRepresentedByAccountId() == null
                && loan.getCurrency().equals(payment.getCurrency())
                && !LoanMovementClassification.isSettledImport(loan)
                && new BigDecimal(loan.getCurrentBalance()).signum() > 0;
    }

    private Review funding(Transaction source) {
        Account account =
                accounts.findByIdAndUserId(source.getAccountId(), source.getUserId()).orElseThrow();
        LocalDate cutover = account.getLiabilityConvertedAt();
        if (cutover == null) return unavailable(source, Kind.NONE);
        Liability loan =
                loans.findByConvertedFromAccountIdAndUserId(account.getId(), source.getUserId())
                        .orElse(null);
        if (!eligible(loan, source)
                || !cutover.equals(loan.getBalanceStartDate())
                || !LoanPostingPolicy.isHistorical(loan, source.getDate(), source.getCreatedAt())
                || source.getType() != TransactionType.EXPENSE
                || source.getInvestmentQuantity() != null
                || source.getMovementType() != null
                || source.getLiabilityId() != null
                || source.getOriginalCurrency() != null
                || source.getAmount().compareTo(source.getBalanceAmount()) != 0
                || account.getBalance().signum() != 0
                || account.getLiabilityTransferredBalance() == null
                || account.getLiabilityTransferredBalance()
                                .negate()
                                .compareTo(loan.getOpeningBalance())
                        != 0
                || !source.getCurrency().equals(account.getCurrency())
                || loan.getOpeningBalance().signum() <= 0
                || loan.getOpeningPrincipal().compareTo(source.getAmount()) < 0)
            return unavailable(source, Kind.LOCKED);
        LoanCorrection debt = limits(loan, null);
        LocalDate start =
                account.getOpeningDate().isAfter(loan.getStartDate())
                        ? account.getOpeningDate()
                        : loan.getStartDate();
        TransactionCorrection values =
                new TransactionCorrection(
                        Kind.CONVERTED_DRAW,
                        source.getAmount(),
                        source.getCurrency(),
                        null,
                        loan.getId(),
                        debt.balance(),
                        debt.draw(),
                        debt.minimum(),
                        debt.maximum(),
                        start,
                        cutover);
        return new Review(values, account, null, null, null, debt);
    }

    @Override
    public void correctDraw(TransferEdit edit) {
        TransferUpdateRequest request = edit.request();
        Review review = funding(edit.source());
        TransactionCorrection values = review.values();
        if (values.kind() != Kind.CONVERTED_DRAW
                || values.verify(request.getCorrection()) != Action.FINANCING
                || !edit.sameRoute()
                || request.getInvestment() != null
                || request.getOriginalAmount() != null
                || (edit.sameTerms() && !edit.datesChanged())) throw reviewRequired();

        Liability loan = review.debt().loan();
        BigDecimal delta = request.getAmount().subtract(edit.source().getAmount());
        BigDecimal opening = loan.getOpeningBalance().add(delta);
        if (request.getDate().isBefore(values.earliestDate())
                || opening.signum() <= 0
                || !LoanPostingPolicy.isHistorical(
                        loan, request.getDate(), edit.source().getCreatedAt()))
            throw LoanCorrection.invalid();
        validateLedger(edit, review.account());
        if (delta.signum() == 0) return;
        loan.setOpeningPrincipal(review.debt().apply(delta));
        loan.setOpeningBalance(opening);
        review.account().setLiabilityTransferredBalance(opening.negate());
        loans.save(loan);
        accounts.save(review.account());
    }

    /** Moving a historical draw must not put a repayment ahead of the funds it repaid. */
    private void validateLedger(TransferEdit edit, Account account) {
        TreeMap<LocalDate, BigDecimal> postings = new TreeMap<>();
        for (Transaction row :
                transactions.findByUserIdAndAccountId(account.getUserId(), account.getId())) {
            if (!account.getId().equals(row.getAccountId())
                    || row.getId().equals(edit.source().getId())) continue;
            BigDecimal amount = row.getBalanceAmount();
            postings.merge(
                    row.getDate(),
                    row.getType() == TransactionType.INCOME ? amount : amount.negate(),
                    BigDecimal::add);
        }
        postings.merge(
                edit.request().getDate(), edit.request().getAmount().negate(), BigDecimal::add);
        BigDecimal balance = account.getOpeningBalance();
        for (BigDecimal day : postings.values()) {
            balance = balance.add(day);
            if (balance.signum() > 0) throw LoanCorrection.invalid();
        }
    }

    private Review purchase(Transaction payment) {
        if (!TransactionCorrectionService.linkedPayment(payment))
            return unavailable(payment, Kind.NONE);
        Long owner = payment.getUserId(), propertyId = payment.getRealEstateId();
        RealEstateProperty property =
                propertyId == null
                        ? null
                        : properties.findByIdAndUserId(propertyId, owner).orElse(null);
        if (propertyId != null
                && (property == null
                        || !property.isActive()
                        || property.getAcquisitionType() != AcquisitionType.PURCHASE
                        || property.getAssetId() == null))
            return unavailable(payment, Kind.PAYMENT_ONLY);
        Long assetId = property == null ? payment.getAssetId() : property.getAssetId();
        Asset item = assets.findByIdAndUserId(assetId, owner).orElse(null);
        if (item == null
                || item.getAcquisitionType() != AcquisitionType.PURCHASE
                || item.getSoldDate() != null
                || item.getArchivedOn() != null
                || !item.getCurrency().equals(payment.getCurrency())
                || (property == null ? !item.isPhysical() : item.getImportSource() != null)
                || item.getQuantity().signum() <= 0) return unavailable(payment, Kind.PAYMENT_ONLY);
        BigDecimal price =
                property == null
                        ? MoneyPrecision.calculated(
                                item.getQuantity().multiply(item.getPurchasePrice()))
                        : property.getPurchasePriceDecimal();
        LiabilityTranche tranche = directDraw(payment, price, item.getPurchaseDate());
        Liability loan =
                tranche == null
                        ? null
                        : loans.findByIdAndUserId(tranche.getLiabilityId(), owner).orElse(null);
        LoanCorrection debt = eligible(loan, payment) ? limits(loan, tranche) : null;
        TransactionCorrection values =
                new TransactionCorrection(
                        Kind.PURCHASE,
                        payment.getAmount(),
                        payment.getCurrency(),
                        price,
                        debt == null ? null : loan.getId(),
                        debt == null ? null : debt.balance(),
                        debt == null ? null : debt.draw(),
                        debt == null ? null : debt.minimum(),
                        debt == null ? null : debt.maximum(),
                        null,
                        null);
        return new Review(values, null, item, property, tranche, debt);
    }

    private LiabilityTranche directDraw(
            Transaction payment, BigDecimal price, LocalDate purchaseDate) {
        Long owner = payment.getUserId();
        List<LiabilityTranche> candidates =
                payment.getRealEstateId() == null
                        ? tranches.findByAssetIdAndUserId(payment.getAssetId(), owner)
                        : tranches.findByRealEstateIdAndUserId(payment.getRealEstateId(), owner);
        List<LiabilityTranche> direct =
                candidates.stream()
                        .filter(
                                t ->
                                        t.isDirectDisbursement()
                                                && t.getStatus() == TrancheStatus.DRAWN
                                                && t.getReversedDate() == null)
                        .toList();
        if (direct.size() != 1) return null;
        List<Transaction> linked =
                payment.getRealEstateId() == null
                        ? transactions.findByAssetIdAndUserId(payment.getAssetId(), owner)
                        : transactions.findByRealEstateIdAndUserId(
                                payment.getRealEstateId(), owner);
        if (linked.stream()
                .filter(TransactionCorrectionService::linkedPayment)
                .anyMatch(other -> !other.getId().equals(payment.getId()))) return null;
        LiabilityTranche draw = direct.getFirst();
        if (!Objects.equals(draw.getDrawnDate(), purchaseDate)
                || draw.getDrawnAmount() == null
                || draw.getDrawnAmount().add(payment.getAmount()).compareTo(price) != 0
                || (draw.getCapitalizedAmount() != null
                        && draw.getCapitalizedAmount().signum() != 0)
                || (draw.getValuationChange() != null && draw.getValuationChange().signum() != 0))
            return null;
        return draw;
    }

    @Override
    public LocalDate correctPayment(Transaction payment, TransactionRequest request) {
        Review review = purchase(payment);
        TransactionCorrection values = review.values();
        if (!TransactionCorrectionService.linkedPayment(payment)
                || !Objects.equals(request.getRealEstateId(), payment.getRealEstateId())
                || !Objects.equals(request.getAssetId(), payment.getAssetId())
                || request.getType() != payment.getType()
                || request.getMovementType() != null
                || request.getInvestment() != null
                || request.getLiabilityId() != null
                || !Objects.equals(request.getCurrency(), payment.getCurrency()))
            throw reviewRequired();
        BigDecimal delta = request.getAmount().subtract(payment.getAmount());
        if (delta.signum() == 0) throw reviewRequired();
        Action action = values.verify(request.getCorrection());
        if (action == Action.PAYMENT) return payment.getDate();
        if (values.kind() != Kind.PURCHASE) throw reviewRequired();
        if (action == Action.FINANCING) {
            if (review.debt() == null) throw reviewRequired();
            review.tranche().setDrawnAmount(review.debt().apply(delta.negate()));
            tranches.save(review.tranche());
            loans.save(review.debt().loan());
            return review.tranche().getDrawnDate();
        }
        adjustPrice(review, delta);
        return review.item().getPurchaseDate();
    }

    private void adjustPrice(Review review, BigDecimal delta) {
        Asset item = review.item();
        BigDecimal price = review.values().purchasePrice().add(delta);
        BigDecimal unit =
                price.divide(item.getQuantity(), CALCULATION_SCALE, RoundingMode.HALF_UP)
                        .stripTrailingZeros();
        int scale = MoneyPrecision.scale(item.getCurrency());
        if (price.signum() <= 0
                || unit.signum() <= 0
                || price.precision() - price.scale() > 26
                || unit.multiply(item.getQuantity())
                                .subtract(price)
                                .abs()
                                .movePointRight(scale)
                                .compareTo(new BigDecimal("0.5"))
                        >= 0)
            throw InvalidTransactionException.correction(
                    "price", "Check the corrected purchase price and quantity.");
        if (review.property() != null) {
            propertyService.synchronizeAcquisitionCost(review.property(), item, delta);
            assets.save(item);
        } else assetService.correctPurchasePrice(item, unit);
    }
}
