package org.openfinance.util;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransactionSplitRequest;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.entity.Account;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LoanComponent;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;

/** The same origination boundary applies to every route that posts a loan movement. */
public final class LoanPostingPolicy {
    private LoanPostingPolicy() {}

    /** Imported opening debt already incorporates every principal movement before this boundary. */
    public static boolean isHistorical(
            Liability liability, LocalDate date, LocalDateTime recordedAt) {
        return liability.getConvertedFromAccountId() != null
                && liability.getBalanceStartDate() != null
                && date != null
                && (date.isBefore(liability.getBalanceStartDate())
                        || (date.equals(liability.getBalanceStartDate())
                                && recordedAt != null
                                && liability.getCreatedAt() != null
                                && !recordedAt.isAfter(liability.getCreatedAt())));
    }

    /** A specified principal and an itemized payment describe the same debt reduction. */
    public static void validateAllocation(TransactionRequest request, BigDecimal derived) {
        BigDecimal principal = request.getPrincipalAmount();
        boolean repayment = request.getMovementType() == MovementType.REPAYMENT;
        if (!repayment && principal != null && principal.signum() != 0) throw mismatch();
        if (request.getSplits() == null || request.getSplits().isEmpty()) return;
        if (!repayment) {
            if (request.getSplits().stream()
                    .anyMatch(line -> line.getLoanComponent() == LoanComponent.PRINCIPAL))
                throw mismatch();
            return;
        }
        if (principal == null || principal.compareTo(derived) == 0) return;
        BigDecimal rate = request.getConversionRate();
        if (rate != null) {
            // The account rounds each FX charge independently. Principal absorbs those remainders.
            long charges = request.getSplits().stream().filter(LoanPostingPolicy::isCharge).count();
            int scale = MoneyPrecision.scale(request.getCurrency());
            BigDecimal tolerance = BigDecimal.valueOf(charges, scale).divide(BigDecimal.TWO);
            if (principal.subtract(derived).multiply(rate).abs().compareTo(tolerance) <= 0) return;
        }
        throw mismatch();
    }

    public static boolean isCharge(TransactionSplitRequest split) {
        return split.getLoanComponent() == null
                ? split.getCategoryId() != null
                : split.getLoanComponent() != LoanComponent.PRINCIPAL;
    }

    private static InvalidTransactionException mismatch() {
        return InvalidTransactionException.correction(
                "principal",
                "The principal must match the repayment split. Check the principal, interest and fees.");
    }

    /** Linking a booked payment is metadata, not a second posting against opening debt. */
    public static void validateLink(
            Liability liability, TransactionRequest request, Transaction existing) {
        if (existing == null
                || !isHistorical(liability, existing.getDate(), existing.getCreatedAt())) {
            validateDate(liability, request.getDate());
            return;
        }
        validateUnchangedPayment(request, existing);
        if (request.getLiabilityId() != null
                && (request.getMovementType() == null
                        || !Set.of(
                                        MovementType.REPAYMENT,
                                        MovementType.INTEREST,
                                        MovementType.INSURANCE,
                                        MovementType.FEE)
                                .contains(request.getMovementType())
                        || request.getTrancheId() != null)) {
            throw InvalidTransactionException.liabilityConversion(
                    "history", "Link an existing payment without changing its cash movement");
        }
    }

    private static void validateUnchangedPayment(TransactionRequest request, Transaction existing) {
        if (existing.getType() != TransactionType.EXPENSE
                || existing.getTransferId() != null
                || !samePosting(request, existing)) {
            throw InvalidTransactionException.liabilityConversion(
                    "history", "Link an existing payment without changing its cash movement");
        }
    }

    /** A converted account can be either side of a split. Its cash and allocations are frozen. */
    public static void validateStatement(
            Account account,
            Transaction existing,
            TransactionResponse before,
            TransactionRequest request) {
        if (account.getLiabilityConvertedAt() == null) return;
        if (!samePosting(request, existing)
                || request.getInvestment() != null
                || existing.getInvestmentQuantity() != null
                || request.getMovementType() != existing.getMovementType()
                || !Objects.equals(request.getLiabilityId(), existing.getLiabilityId())
                || !Objects.equals(request.getTrancheId(), existing.getTrancheId())
                || !Objects.equals(request.getAssetId(), existing.getAssetId())
                || !Objects.equals(request.getRealEstateId(), existing.getRealEstateId())
                || !sameAmount(request.getPrincipalAmount(), existing.getPrincipalAmount())
                || !sameAmount(request.getValuationChange(), existing.getValuationChange())
                || !sameAllocations(before, request)) {
            account.requireEditableLedger();
        }
    }

    private static boolean samePosting(TransactionRequest request, Transaction existing) {
        return request.getType() == existing.getType()
                && Objects.equals(request.getDate(), existing.getDate())
                && Objects.equals(request.getAccountId(), existing.getAccountId())
                && Objects.equals(request.getCurrency(), existing.getCurrency())
                && Objects.equals(request.getOriginalCurrency(), existing.getOriginalCurrency())
                && sameAmount(request.getAmount(), existing.getAmount())
                && sameAmount(request.getOriginalAmount(), existing.getOriginalAmount())
                && sameAmount(request.getConversionRate(), existing.getConversionRate());
    }

    private static boolean sameAllocations(TransactionResponse before, TransactionRequest request) {
        List<TransactionSplitResponse> old =
                before.getSplits() == null ? List.of() : before.getSplits();
        List<TransactionSplitRequest> lines =
                request.getSplits() == null ? List.of() : request.getSplits();
        if (old.size() != lines.size()) return false;
        for (int i = 0; i < old.size(); i++) {
            TransactionSplitResponse prior = old.get(i);
            TransactionSplitRequest line = lines.get(i);
            TransactionType direction =
                    line.getDirection() == null ? request.getType() : line.getDirection();
            if ((prior.getDirection() == null ? before.getType() : prior.getDirection())
                            != direction
                    || !Objects.equals(prior.getToAccountId(), line.getToAccountId())
                    || !Objects.equals(
                            prior.getTransferTransactionId(), line.getTransferTransactionId())
                    || prior.getLoanComponent() != line.getLoanComponent()
                    || !sameAmount(prior.getAmount(), line.getAmount())) return false;
            if (prior.getToAccountId() != null) {
                BigDecimal received =
                        line.getTransferAmount() == null
                                ? line.getAmount()
                                : line.getTransferAmount();
                if (!sameAmount(prior.getTransferAmount(), received)) return false;
            }
        }
        return true;
    }

    private static boolean sameAmount(BigDecimal first, BigDecimal second) {
        return first == null ? second == null : second != null && first.compareTo(second) == 0;
    }

    public static void validateDate(Liability liability, LocalDate date) {
        if (date != null
                && liability.getBalanceStartDate() != null
                && date.isBefore(liability.getBalanceStartDate())) {
            throw InvalidTransactionException.liabilityConversion(
                    "date",
                    "Record managed payments on or after the conversion date; earlier payments are already in the imported history");
        }
        if (date == null
                || date.isAfter(ReportingClock.today())
                || (liability.getStartDate() != null && date.isBefore(liability.getStartDate()))) {
            throw new InvalidTransactionException(
                    "Loan movement date must fall between loan origination and today");
        }
    }
}
