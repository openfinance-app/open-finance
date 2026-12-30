package org.openfinance.service;

import static org.openfinance.service.TradeAmounts.divide;
import static org.openfinance.service.TradeAmounts.invalid;
import static org.openfinance.service.TradeAmounts.positive;
import static org.openfinance.util.MoneyPrecision.calculated;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;
import org.openfinance.dto.InvestmentMovementRequest;
import org.openfinance.dto.TradeExecution;
import org.openfinance.dto.TradeExecution.Fixed;
import org.openfinance.dto.TradeExecution.Source;
import org.openfinance.dto.TradeQuote;
import org.openfinance.dto.TransactionResponse.InvestmentReceipt;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Transaction;
import org.openfinance.util.MoneyPrecision;

/** Terms in the two units the user actually exchanged, independent of portfolio valuations. */
record InvestmentTrade(Transaction debit, Transaction credit) {
    boolean purchase() {
        return debit.getInvestmentQuantity() == null;
    }

    boolean sale() {
        return credit.getInvestmentQuantity() == null;
    }

    boolean eligible() {
        if (purchase()) return InvestmentTransfer.terms(debit, credit) != null;
        if (debit.getAssetId() == null
                || debit.isInvestmentCash()
                || debit.getInvestmentQuantity().signum() >= 0
                || debit.getBalanceAmount().signum() != 0) return false;
        if (sale()) return positive(credit.getBalanceAmount());
        return credit.getAssetId() != null
                && !Objects.equals(debit.getAssetId(), credit.getAssetId())
                && !credit.isInvestmentCash()
                && credit.getBalanceAmount().signum() == 0
                && positive(credit.getInvestmentQuantity());
    }

    boolean originalCash() {
        if (purchase())
            return debit.getOriginalAmount() != null && debit.getOriginalCurrency() != null;
        return credit.getOriginalAmount() != null
                && credit.getOriginalCurrency() != null
                && !credit.getOriginalCurrency().equalsIgnoreCase(debit.getCurrency())
                && !credit.getOriginalCurrency().equalsIgnoreCase(credit.getCurrency());
    }

    String currency() {
        Transaction cash = purchase() ? debit : credit;
        return originalCash() ? cash.getOriginalCurrency() : cash.getCurrency();
    }

    BigDecimal paid() {
        return originalCash() ? debit.getOriginalAmount() : debit.getAmount();
    }

    BigDecimal proceeds() {
        return originalCash() ? credit.getOriginalAmount() : credit.getAmount();
    }

    int cashDecimals() {
        if (!sale() && !purchase()) return 18;
        BigDecimal cash = purchase() ? paid() : proceeds();
        return Math.min(
                18, Math.max(MoneyPrecision.scale(currency()), cash.stripTrailingZeros().scale()));
    }

    TradeAmounts booked() {
        return new TradeAmounts(
                purchase(),
                purchase() ? paid() : debit.getInvestmentQuantity().abs(),
                sale() ? proceeds() : credit.getInvestmentQuantity());
    }

    /**
     * A rounded foreign statement must not replace an exact executed conversion or fixed parity.
     */
    BigDecimal rate(BigDecimal fee) {
        if (positive(debit.getTransferUnitRate())) return debit.getTransferUnitRate();
        if (!purchase()) return booked().price(fee);
        InvestmentReceipt terms = InvestmentTransfer.terms(debit, credit);
        BigDecimal fx = terms.exchangeRate();
        if (originalCash()) {
            if (currency().equalsIgnoreCase(credit.getCurrency())) fx = BigDecimal.ONE;
            else if (positive(debit.getConversionRate()))
                fx = fx.multiply(debit.getConversionRate());
            else return booked().price(fee);
        }
        return divide(BigDecimal.ONE, terms.unitsPerAmount().multiply(fx));
    }

    /** Respect a fixed purchase charge implicit in older unit-price records. */
    BigDecimal fee() {
        if (debit.getTransferFee() != null) return debit.getTransferFee();
        if (!purchase() || !positive(credit.getInvestmentPrice())) return BigDecimal.ZERO;
        BigDecimal value =
                Objects.requireNonNullElse(
                        credit.getInvestmentValue(),
                        InvestmentTransfer.costInReceiptCurrency(debit, credit));
        if (!positive(value)) return BigDecimal.ZERO;
        BigDecimal gross =
                paid().multiply(credit.getInvestmentQuantity())
                        .multiply(credit.getInvestmentPrice());
        return calculated(paid().subtract(divide(gross, value))).max(BigDecimal.ZERO);
    }

    /** Explicit executions win even when a closing quote differs substantially. */
    boolean hasExecution() {
        if (debit.getTransferRateSource() != null) return true;
        Transaction movement = purchase() ? credit : debit;
        return "RECORDED".equals(movement.getInvestmentPriceSource())
                && positive(movement.getInvestmentPrice());
    }

    Source recordedSource() {
        if (debit.getTransferRateSource() != null)
            return Source.valueOf(debit.getTransferRateSource());
        Transaction movement = purchase() ? credit : debit;
        return "HISTORICAL_CLOSE".equals(movement.getInvestmentPriceSource())
                ? Source.HISTORICAL
                : Source.RECORDED;
    }

    LocalDate recordedDate() {
        Transaction movement = purchase() ? credit : debit;
        return Objects.requireNonNullElse(movement.getInvestmentPriceDate(), debit.getDate());
    }

    /** Save the gross execution price in trade units, and the native asset price separately. */
    void recordExecution(TradeExecution execution) {
        debit.setTransferUnitRate(execution.rate());
        debit.setTransferFee(execution.fee());
        debit.setTransferRateSource(execution.source().name());
        if (sale() && positive(debit.getInvestmentValue()) && positive(proceeds())) {
            BigDecimal grossPrice =
                    calculated(
                            debit.getInvestmentValue()
                                    .multiply(execution.rate())
                                    .divide(proceeds(), MoneyPrecision.CALCULATION_CONTEXT));
            if (positive(grossPrice)) debit.setInvestmentPrice(grossPrice);
        }
        if (purchase() || sale()) {
            Transaction movement = purchase() ? credit : debit;
            movement.setInvestmentPriceDate(debit.getDate());
            movement.setInvestmentPriceSource(
                    execution.source() == Source.HISTORICAL ? "HISTORICAL_CLOSE" : "RECORDED");
        }
    }

    /** For a plain same-currency sale the old API also accepted the cash total in amount. */
    TransferEdit normalizeCash(TransferEdit edit) {
        TransferUpdateRequest request = edit.request();
        if (!sale()
                || !edit.sameRoute()
                || request.getAmount() == null
                || request.getReceivedAmount() != null
                || request.getExecution() != null
                || request.isInvestmentPresent() && request.getInvestment() == null
                || debit.getOriginalAmount() != null
                || credit.getOriginalAmount() != null
                || request.getOriginalAmount() != null
                || !debit.getCurrency().equalsIgnoreCase(credit.getCurrency())
                || debit.getAmount().compareTo(credit.getAmount()) != 0
                || debit.getAmount().compareTo(request.getAmount()) == 0) return edit;
        return edit.withRequest(
                request.toBuilder()
                        .receivedAmount(request.getAmount())
                        .amount(debit.getAmount())
                        .build());
    }

    private TradeAmounts submitted(TransferUpdateRequest request) {
        BigDecimal sent = null;
        if (purchase()) sent = originalCash() ? request.getOriginalAmount() : request.getAmount();
        else if (request.getInvestment() != null) sent = request.getInvestment().getQuantity();
        return new TradeAmounts(
                purchase(),
                sent,
                sale() ? request.getReceivedAmount() : request.getReceivedQuantity());
    }

    boolean edited(TransferUpdateRequest request) {
        if (request.getExecution() != null) return true;
        TradeAmounts amounts = submitted(request), original = booked();
        return (amounts.sent() != null && amounts.sent().compareTo(original.sent()) != 0)
                || (amounts.received() != null
                        && amounts.received().compareTo(original.received()) != 0);
    }

    TransferEdit resolve(TransferEdit edit, TradeQuote quote) {
        TransferUpdateRequest request = edit.request().toBuilder().build();
        TradeAmounts amounts = submitted(request);
        TradeExecution execution = request.getExecution();
        if (execution == null) execution = infer(amounts, quote);
        TradeAmounts checked = amounts.resolve(execution, quote);
        if (purchase()) {
            if (request.getInvestment() != null
                    || amounts.sent() == null
                    || !Objects.equals(debit.getOriginalCurrency(), request.getOriginalCurrency()))
                throw invalid();
        } else {
            InvestmentMovementRequest movement = request.getInvestment();
            if (request.isInvestmentPresent()
                    && (movement == null
                            || movement.getOperation() != InvestmentMovementRequest.Operation.REMOVE
                            || !Objects.equals(movement.getAssetId(), debit.getAssetId())
                            || movement.getPricing() != InvestmentMovementRequest.Pricing.QUANTITY
                            || movement.getQuantity() == null)) throw invalid();
            request.setInvestment(
                    InvestmentMovementRequest.builder()
                            .operation(InvestmentMovementRequest.Operation.REMOVE)
                            .assetId(debit.getAssetId())
                            .quantity(checked.sent())
                            .build());
        }
        request.setExecution(execution);
        if (sale()) request.setReceivedAmount(checked.received());
        else request.setReceivedQuantity(checked.received());
        return edit.withRequest(request);
    }

    /** Backward compatible: explicit paired fills fix both, a single leg fixes only that leg. */
    private TradeExecution infer(TradeAmounts amounts, TradeQuote quote) {
        if (amounts.sent() != null && amounts.received() != null)
            return new TradeExecution(
                    Source.MANUAL, Fixed.BOTH, amounts.price(quote.fee()), quote.fee());
        Fixed fixed = amounts.sent() == null ? Fixed.RECEIVED : Fixed.SENT;
        return new TradeExecution(quote.source(), fixed, quote.rate(), quote.fee());
    }
}
