package org.openfinance.service;

import static org.openfinance.util.MoneyPrecision.calculated;

import java.math.BigDecimal;
import java.math.RoundingMode;
import org.openfinance.dto.TradeExecution;
import org.openfinance.dto.TradeExecution.Fixed;
import org.openfinance.dto.TradeExecution.Source;
import org.openfinance.dto.TradeQuote;
import org.openfinance.exception.InvalidTransactionException;

/**
 * The two statement amounts are the authoritative fills. For a buy, sent is cash including fees.
 * For a sale or swap, received is net cash or net units. No separate fee posting is made.
 */
record TradeAmounts(boolean purchase, BigDecimal sent, BigDecimal received) {
    private static final BigDecimal TOLERANCE = new BigDecimal("0.10");

    static BigDecimal divide(BigDecimal numerator, BigDecimal denominator) {
        if (!positive(denominator)) throw invalid();
        return numerator.divide(denominator, 48, RoundingMode.HALF_UP).stripTrailingZeros();
    }

    BigDecimal price(BigDecimal fee) {
        return purchase ? divide(sent.subtract(fee), received) : divide(received.add(fee), sent);
    }

    static boolean discrepancy(BigDecimal rate, BigDecimal reference) {
        return positive(reference)
                && rate.subtract(reference).abs().compareTo(reference.multiply(TOLERANCE)) >= 0;
    }

    /** Complete a one-sided request or check that the server and the displayed preview agree. */
    TradeAmounts resolve(TradeExecution execution, TradeQuote quote) {
        BigDecimal rate = execution.rate(), fee = execution.fee();
        if (execution.source() == null
                || execution.fixed() == null
                || !positive(rate)
                || fee == null
                || fee.signum() < 0) throw invalid();
        if (execution.source() != Source.MANUAL
                && (execution.source() != quote.source()
                        || rate.compareTo(quote.rate()) != 0
                        || fee.compareTo(quote.fee()) != 0)) throw changed();
        if (execution.fixed() == Fixed.BOTH) {
            if (execution.source() != Source.MANUAL
                    || !valid(sent)
                    || !valid(received)
                    || price(fee).compareTo(rate) != 0) throw invalid();
            return this;
        }
        if (execution.fixed() == Fixed.SENT) {
            if (!valid(sent)) throw invalid();
            BigDecimal next =
                    purchase
                            ? units(sent.subtract(fee), rate)
                            : rounded(sent.multiply(rate).subtract(fee), quote.cashDecimals());
            return new TradeAmounts(purchase, sent, checked(received, next));
        }
        if (!valid(received)) throw invalid();
        BigDecimal next =
                purchase
                        ? rounded(received.multiply(rate).add(fee), quote.cashDecimals())
                        : units(received.add(fee), rate);
        // A rounded cash debit must cover more than the fixed charge.
        if (purchase && next.compareTo(fee) <= 0) throw invalid();
        return new TradeAmounts(purchase, checked(sent, next), received);
    }

    private static BigDecimal units(BigDecimal value, BigDecimal price) {
        return value.divide(price, 18, RoundingMode.HALF_UP).stripTrailingZeros();
    }

    private static BigDecimal rounded(BigDecimal value, int scale) {
        return value.setScale(scale, RoundingMode.HALF_UP).stripTrailingZeros();
    }

    private static BigDecimal checked(BigDecimal submitted, BigDecimal calculated) {
        if (!valid(calculated)) throw invalid();
        if (submitted != null && submitted.compareTo(calculated) != 0) throw changed();
        return calculated;
    }

    static boolean positive(BigDecimal value) {
        return value != null && value.signum() > 0;
    }

    private static boolean valid(BigDecimal value) {
        return positive(value)
                && value.precision() - value.scale() <= 26
                && calculated(value).compareTo(value) == 0;
    }

    static InvalidTransactionException invalid() {
        return InvalidTransactionException.correction(
                "trade",
                "Check the trade price, fee and quantities. Both amounts must be positive.");
    }

    private static InvalidTransactionException changed() {
        return InvalidTransactionException.correction(
                "tradeChanged",
                "The trade amounts no longer match the quoted rate. Reopen the transfer and review both amounts.");
    }
}
