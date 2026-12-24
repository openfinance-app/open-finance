package org.openfinance.util;

import java.math.BigDecimal;
import java.util.Objects;
import org.openfinance.entity.Liability;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;

/** Contextual labels for the imported debt ledger; this never changes the booked movement. */
public final class LoanMovementClassification {
    private LoanMovementClassification() {}

    public static boolean isSourceAccount(Liability loan, Transaction transaction) {
        return loan.getConvertedFromAccountId() != null
                && Objects.equals(loan.getConvertedFromAccountId(), transaction.getAccountId());
    }

    /** The conversion validated every entry for loans that were already paid at cutover. */
    public static boolean isSettledImport(Liability loan) {
        return loan.getConvertedFromAccountId() != null
                && loan.getOpeningBalance().signum() == 0
                && loan.getOpeningPrincipal().signum() > 0;
    }

    public static MovementType classify(Liability loan, Transaction transaction) {
        return classify(loan, transaction, false);
    }

    public static MovementType classify(
            Liability loan, Transaction transaction, boolean hasSplits) {
        if (transaction.getMovementType() != null) return transaction.getMovementType();
        if (!isSourceAccount(loan, transaction)) return null;
        // The only unpaired income in a verified settlement is the closing interest credit.
        // A later category edit cannot turn it into a bank payment.
        if (isSettledImport(loan)
                && transaction.getType() == TransactionType.INCOME
                && transaction.getTransferId() == null
                && !hasSplits) return MovementType.INTEREST;
        // Transfers have one signed row per account, as in the account balance calculation.
        BigDecimal delta = transaction.getBalanceAmount();
        if (transaction.getType() != TransactionType.INCOME) delta = delta.negate();
        if (delta.signum() == 0) return null;
        return delta.signum() > 0 ? MovementType.REPAYMENT : MovementType.DISBURSEMENT;
    }

    public static boolean isPayment(MovementType type) {
        return type == MovementType.REPAYMENT
                || type == MovementType.INTEREST
                || type == MovementType.INSURANCE
                || type == MovementType.FEE;
    }
}
