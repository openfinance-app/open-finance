package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.TreeMap;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityTranche;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.util.LoanPostingPolicy;

/** Bounds on a correction to one draw. The contract, later draws and repayments stay intact. */
record LoanCorrection(
        Liability loan,
        BigDecimal balance,
        BigDecimal draw,
        BigDecimal minimum,
        BigDecimal maximum) {

    static LoanCorrection limits(
            Liability loan,
            LiabilityTranche tranche,
            BigDecimal allocated,
            List<Transaction> movements,
            List<LiabilityTranche> tranches) {
        BigDecimal balance = new BigDecimal(loan.getCurrentBalance());
        BigDecimal draw = tranche == null ? loan.getOpeningPrincipal() : tranche.getDrawnAmount();
        LocalDate start = tranche == null ? loan.getBalanceStartDate() : tranche.getDrawnDate();
        TreeMap<LocalDate, BigDecimal> changes = new TreeMap<>();
        BigDecimal borrowed = loan.getOpeningPrincipal();
        for (Transaction movement : movements) {
            if (LoanPostingPolicy.isHistorical(loan, movement.getDate(), movement.getCreatedAt()))
                continue;
            BigDecimal amount;
            if (movement.getMovementType() == MovementType.DISBURSEMENT) {
                amount =
                        movement.getOriginalCurrency() != null
                                ? movement.getOriginalAmount()
                                : movement.getAmount();
                borrowed = borrowed.add(amount);
            } else if (movement.getPrincipalAmount() != null)
                amount = movement.getPrincipalAmount().negate();
            else continue;
            changes.merge(movement.getDate(), amount, BigDecimal::add);
        }
        // Only direct draws lack a corresponding cash transaction.
        for (LiabilityTranche other : tranches) {
            if (!other.isDirectDisbursement() || other.getDrawnAmount() == null) continue;
            changes.merge(other.getDrawnDate(), other.getDrawnAmount(), BigDecimal::add);
            if (other.getReversedDate() != null)
                changes.merge(
                        other.getReversedDate(), other.getDrawnAmount().negate(), BigDecimal::add);
            else borrowed = borrowed.add(other.getDrawnAmount());
        }
        BigDecimal limit = new BigDecimal(loan.getPrincipal()).subtract(borrowed).add(draw);
        if (tranche != null) limit = limit.min(tranche.getPlannedAmount());
        BigDecimal debt = balance, least = debt;
        for (BigDecimal change : changes.tailMap(start, false).descendingMap().values()) {
            debt = debt.subtract(change);
            least = least.min(debt);
        }
        if (tranche == null) least = least.min(loan.getOpeningBalance());
        return new LoanCorrection(loan, balance, draw, draw.subtract(least).max(allocated), limit);
    }

    BigDecimal apply(BigDecimal delta) {
        BigDecimal corrected = draw.add(delta);
        BigDecimal outstanding = balance.add(delta);
        if (corrected.signum() <= 0
                || corrected.compareTo(minimum) < 0
                || corrected.compareTo(maximum) > 0
                || outstanding.signum() < 0) throw invalid();
        loan.setCurrentBalance(outstanding.toPlainString());
        return corrected;
    }

    static InvalidTransactionException invalid() {
        return InvalidTransactionException.correction(
                "limits", "Check the draw date, loan limit, and principal already repaid.");
    }
}
