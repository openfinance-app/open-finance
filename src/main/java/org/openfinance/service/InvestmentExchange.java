package org.openfinance.service;

import static org.openfinance.util.MoneyPrecision.CALCULATION_CONTEXT;
import static org.openfinance.util.MoneyPrecision.calculated;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;
import org.openfinance.dto.InvestmentMovementRequest;
import org.openfinance.dto.InvestmentMovementRequest.Operation;
import org.openfinance.dto.InvestmentMovementRequest.Pricing;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.InvalidTransactionException;

/** Book both sides of a validated sale or swap without revaluing unrelated ledger details. */
final class InvestmentExchange {
    private InvestmentExchange() {}

    static boolean correction(TransferEdit edit) {
        Transaction debit = edit.source(), credit = edit.receipt();
        TransferUpdateRequest request = edit.request();
        boolean units = debit.getInvestmentQuantity() != null;
        boolean swap = units && credit.getInvestmentQuantity() != null;
        if (request.getReceivedQuantity() != null && !swap) {
            if (units
                    || InvestmentTransfer.terms(debit, credit) == null
                    || request.getReceivedQuantity().compareTo(credit.getInvestmentQuantity()) != 0)
                throw TransferEdit.protectedReceipt();
        }
        if (request.getReceivedAmount() != null && (!units || swap)) throw invalidProceeds();
        if (!units) return false;
        boolean datesOnly =
                edit.datesChanged() && edit.sameTerms() && !request.isInvestmentPresent();
        if (!swap && request.getReceivedAmount() == null && !datesOnly) {
            if (edit.sameRoute()
                    && !edit.sameTerms()
                    && (originalProceeds(edit)
                            || !debit.getCurrency().equalsIgnoreCase(credit.getCurrency())
                            || debit.getAmount().compareTo(credit.getAmount()) != 0)
                    && (!request.isInvestmentPresent() || request.getInvestment() != null))
                throw invalidProceeds();
            return false;
        }
        InvestmentMovementRequest funding = request.getInvestment();
        if (!edit.sameRoute()
                || request.getDate() == null
                || debit.getAssetId() == null
                || debit.isInvestmentCash()
                || debit.getInvestmentQuantity().signum() >= 0
                || debit.getBalanceAmount().signum() != 0
                || request.isInvestmentPresent()
                        && (funding == null
                                || funding.getOperation() != Operation.REMOVE
                                || !Objects.equals(debit.getAssetId(), funding.getAssetId())))
            throw swap && debit.getAssetId() != null
                    ? invalidSwap()
                    : TransferEdit.protectedReceipt();
        if (swap) return swapCorrection(edit);
        if (!edit.sameTerms()
                || proceeds(edit).signum() <= 0
                || credit.getBalanceAmount().signum() <= 0
                || funding != null
                        && (funding.getPricing() != Pricing.QUANTITY
                                || funding.getQuantity() == null
                                || funding.getQuantity().signum() <= 0)) throw invalidProceeds();
        return true;
    }

    private static boolean swapCorrection(TransferEdit edit) {
        Transaction receipt = edit.receipt();
        TransferUpdateRequest request = edit.request();
        InvestmentMovementRequest funding = request.getInvestment();
        if (receipt.getAssetId() == null
                || receipt.isInvestmentCash()
                || receipt.getBalanceAmount().signum() != 0
                || receipt.getInvestmentQuantity().signum() <= 0
                || Objects.equals(receipt.getAssetId(), edit.source().getAssetId()))
            throw TransferEdit.protectedReceipt();
        if (request.getReceivedQuantity() == null) {
            if (edit.sameTerms() && funding == null && !request.isInvestmentPresent())
                return edit.datesChanged();
            throw invalidSwap();
        }
        if (funding == null
                || funding.getPricing() != Pricing.QUANTITY
                || funding.getQuantity() == null
                || funding.getQuantity().signum() <= 0
                || request.getReceivedQuantity().signum() <= 0
                || !edit.sameTerms()
                        && (edit.source().getOriginalCurrency() != null
                                || request.getOriginalCurrency() != null)) throw invalidSwap();
        return true;
    }

    private static InvalidTransactionException invalidSwap() {
        return InvalidTransactionException.correction(
                "swap",
                "Enter both quantities for the exchange and keep the original accounts and holdings.");
    }

    /** A date-only edit can retain the original instruction. */
    static InvestmentMovementRequest sentUnits(TransferEdit edit) {
        if (edit.request().isInvestmentPresent()) return edit.request().getInvestment();
        return InvestmentMovementRequest.builder()
                .assetId(edit.source().getAssetId())
                .operation(Operation.REMOVE)
                .quantity(edit.source().getInvestmentQuantity().abs())
                .build();
    }

    /**
     * Correcting a posting date must preserve both original amounts and the source of the price.
     */
    static boolean unchanged(TransferEdit edit) {
        if (!edit.sameTerms() || sentUnitsChanged(edit)) return false;
        BigDecimal units = edit.request().getReceivedQuantity();
        if (units != null) return units.compareTo(edit.receipt().getInvestmentQuantity()) == 0;
        return proceeds(edit).compareTo(recordedProceeds(edit)) == 0;
    }

    static InvestmentMovementRequest receivedUnits(TransferEdit edit, ExchangeRateService rates) {
        Transaction source = edit.source(), receipt = edit.receipt();
        // When an imported swap has two independent quotes, the reviewed trade value is
        // the cost of the new units. A change to dates alone preserves both imported amounts.
        boolean alignCost =
                source.getCurrency().equalsIgnoreCase(receipt.getCurrency())
                        && receipt.getOriginalAmount() == null
                        && source.getAmount().compareTo(receipt.getAmount()) != 0
                        && (sentUnitsChanged(edit)
                                || edit.request()
                                                .getReceivedQuantity()
                                                .compareTo(receipt.getInvestmentQuantity())
                                        != 0);
        if (!edit.sameTerms() || alignCost) {
            source.setAmount(edit.request().getAmount());
            receipt.setAmount(
                    convert(
                            source.getAmount(),
                            source.getCurrency(),
                            receipt.getCurrency(),
                            edit.request().getDate(),
                            rates));
            TransactionService.retainTransferSourceAmount(receipt, source);
        }
        return InvestmentMovementRequest.builder()
                .assetId(receipt.getAssetId())
                .operation(Operation.ADD)
                .quantity(edit.request().getReceivedQuantity())
                .build();
    }

    /** The original proceeds can be in a third currency, distinct from both ledger currencies. */
    private static boolean originalProceeds(TransferEdit edit) {
        return new InvestmentTrade(edit.source(), edit.receipt()).originalCash();
    }

    private static BigDecimal proceeds(TransferEdit edit) {
        BigDecimal amount = edit.request().getReceivedAmount();
        return amount == null ? recordedProceeds(edit) : amount;
    }

    private static BigDecimal recordedProceeds(TransferEdit edit) {
        return new InvestmentTrade(edit.source(), edit.receipt()).proceeds();
    }

    private static boolean sentUnitsChanged(TransferEdit edit) {
        InvestmentMovementRequest funding = edit.request().getInvestment();
        return funding != null
                && funding.getQuantity() != null
                && funding.getQuantity().compareTo(edit.source().getInvestmentQuantity().abs())
                        != 0;
    }

    static void settleCash(TransferEdit edit, ExchangeRateService rates) {
        Transaction source = edit.source(), receipt = edit.receipt();
        BigDecimal proceeds = proceeds(edit);
        boolean original = originalProceeds(edit);
        boolean changed = proceeds.compareTo(recordedProceeds(edit)) != 0;
        // A quantity correction on an unpriced import still needs the actual sale value.
        // Preserve the booked proceeds and any already recorded execution on a units-only edit.
        if (!changed
                && edit.sent().equals(edit.request().getDate())
                && (source.getInvestmentValue() != null || !sentUnitsChanged(edit))) return;
        if (changed && original) {
            if (receipt.getConversionRate() == null || receipt.getConversionRate().signum() <= 0)
                throw invalidProceeds();
            receipt.setOriginalAmount(proceeds);
            receipt.setAmount(calculated(proceeds.multiply(receipt.getConversionRate())));
        } else if (changed) receipt.setAmount(proceeds);
        BigDecimal value =
                convert(
                        receipt.getAmount(),
                        receipt.getCurrency(),
                        source.getCurrency(),
                        edit.request().getDate(),
                        rates);
        if (source.getOriginalCurrency() != null) {
            if (!source.getOriginalCurrency().equalsIgnoreCase(receipt.getCurrency()))
                throw invalidProceeds();
            source.setOriginalAmount(receipt.getAmount());
            source.setConversionRate(
                    value.divide(receipt.getAmount(), CALCULATION_CONTEXT)
                            .setScale(48, java.math.RoundingMode.HALF_UP)
                            .stripTrailingZeros());
        }
        source.setAmount(value);
        if (!original && (changed || receipt.getOriginalAmount() != null))
            TransactionService.retainTransferSourceAmount(receipt, source);
    }

    private static BigDecimal convert(
            BigDecimal amount, String from, String to, LocalDate day, ExchangeRateService rates) {
        BigDecimal value =
                from.equalsIgnoreCase(to) ? amount : rates.convert(amount, from, to, day);
        if (value == null
                || calculated(value).signum() <= 0
                || value.precision() - value.scale() > 26) throw invalidProceeds();
        return calculated(value);
    }

    static InvalidTransactionException invalidProceeds() {
        return InvalidTransactionException.correction(
                "proceeds", "Enter the units sold and the proceeds in the currency of the sale.");
    }
}
